<?php
declare(strict_types=1);

final class ChatAccessError extends RuntimeException {
    public int $status;
    public function __construct(string $reason, int $status) {
        parent::__construct($reason);
        $this->status = $status;
    }
}

function chat_access_id(mixed $value): ?string {
    if (is_int($value)) $value = (string) $value;
    if (!is_string($value) || !preg_match('/^[1-9][0-9]{0,18}$/D', $value)) return null;
    if (strlen($value) === 19 && strcmp($value, '9223372036854775807') > 0) return null;
    return $value;
}

// Forward one session cookie to the existing auth authority, never signing keys.
function chat_access_profile(string $cookie): array {
    $body = '';
    $curl = curl_init('http://127.0.0.1:8085/auth/profile');
    curl_setopt_array($curl, [
        CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_CONNECTTIMEOUT_MS => 1000,
        CURLOPT_TIMEOUT_MS => 3000,
        CURLOPT_PROXY => '',
        CURLOPT_HTTPHEADER => ['Accept: application/json', 'Cookie: ' . $cookie],
        CURLOPT_WRITEFUNCTION => static function ($handle, string $chunk) use (&$body): int {
            if (strlen($body) + strlen($chunk) > 16384) return 0;
            $body .= $chunk;
            return strlen($chunk);
        },
    ]);
    $ok = curl_exec($curl);
    $status = curl_getinfo($curl, CURLINFO_RESPONSE_CODE);
    $type = curl_getinfo($curl, CURLINFO_CONTENT_TYPE) ?: '';
    curl_close($curl);
    if ($ok !== false && $status === 401) throw new ChatAccessError('authentication_required', 401);
    if ($ok === false || $status !== 200 || !preg_match('/^application\/json(?:;|$)/i', $type)) {
        throw new ChatAccessError('authentication_unavailable', 503);
    }
    try { $profile = json_decode($body, true, 32, JSON_THROW_ON_ERROR); }
    catch (Throwable $error) { throw new ChatAccessError('authentication_unavailable', 503); }
    if (!is_array($profile)) throw new ChatAccessError('authentication_unavailable', 503);
    return $profile;
}

function chat_access_check(array $server, array $params, callable $profileReader,
    callable $ownsChat, array $applicationUsers = []): string {
    $method = $server['REQUEST_METHOD'] ?? '';
    if (!in_array($method, ['GET', 'POST'], true)) throw new ChatAccessError('method_not_allowed', 405);
    if (($server['HTTP_SEC_FETCH_SITE'] ?? '') === 'cross-site'
        || ($method === 'POST' && ($server['HTTP_ORIGIN'] ?? '') !== 'https://app.gtstor.com')) {
        throw new ChatAccessError('origin_not_allowed', 403);
    }
    $header = $server['HTTP_COOKIE'] ?? '';
    if (!is_string($header) || strlen($header) > 8192) throw new ChatAccessError('authentication_required', 401);
    $cookies = array_values(array_filter(array_map('trim', explode(';', $header)),
        static fn(string $item): bool => explode('=', $item, 2)[0] === 'gtc_auth'));
    if (count($cookies) !== 1 || !preg_match('/^gtc_auth=[A-Za-z0-9._~-]{1,4096}$/D', $cookies[0])) {
        throw new ChatAccessError('authentication_required', 401);
    }
    $profile = $profileReader($cookies[0]);
    $owner = chat_access_id($profile['gtc_user_id'] ?? null);
    if ($owner === null || chat_access_id($profile['id'] ?? null) === null
        || !is_bool($profile['email_verified'] ?? null)) {
        throw new ChatAccessError('authentication_unavailable', 503);
    }
    if (!$profile['email_verified']) throw new ChatAccessError('email_verification_required', 403);
    $owners = [];
    if (array_key_exists('gtc_user_id', $params)) $owners[] = $params['gtc_user_id'];
    if (array_key_exists('client', $params)) {
        if (!is_array($params['client']) || !array_key_exists('gtc_user_id', $params['client'])) {
            throw new ChatAccessError('owner_mismatch', 403);
        }
        $owners[] = $params['client']['gtc_user_id'];
    }
    if (!$owners) throw new ChatAccessError('owner_required', 400);
    foreach ($owners as $claimed) {
        if (chat_access_id($claimed) !== $owner) throw new ChatAccessError('owner_mismatch', 403);
    }
    $mode = strtolower(trim(is_string($params['mode'] ?? null) ? $params['mode'] : ''));
    // Every verified Web identity now uses the native writer, including new registrations.
    if (in_array($mode, ['proxy', 'sync', 'log', 'log_only', 'logger'], true)) {
        throw new ChatAccessError('legacy_writer_disabled', 409);
    }
    $chat = $params['chat_id'] ?? null;
    if ($chat !== null && $chat !== '') {
        if (!is_string($chat) || !preg_match('/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/Di', $chat)
            || !$ownsChat(strtolower($chat), $owner)) {
            throw new ChatAccessError('chat_not_found', 404);
        }
    }
    return $owner;
}

function require_chat_access(array $params): void {
    header('Cache-Control: no-store');
    try {
        chat_access_check($_SERVER, $params, 'chat_access_profile',
            static function (string $chat, string $owner): bool {
                $result = pg_query_params(db(),
                    'SELECT 1 FROM public.chats WHERE chat_id=$1 AND gtc_user_id=$2 AND is_deleted=FALSE', [$chat, $owner]);
                if (!$result) throw new ChatAccessError('history_unavailable', 503);
                return pg_num_rows($result) === 1;
            });
    } catch (ChatAccessError $error) {
        respond_error($error->status, $error->getMessage(), 'Chat access could not be verified.');
    } catch (Throwable $error) {
        respond_error(503, 'authentication_unavailable', 'Chat access could not be verified.');
    }
}
