#!/usr/bin/env python3
"""Send selected office materials and their metadata over GTC VPN SSH."""
import argparse
import hashlib
import json
import re
import shlex
import subprocess
from datetime import datetime, timezone
from pathlib import Path

SOURCE = Path('/var/lib/travelgtc/content-review/pilot-20260922/owner-uploads')
REMOTE = 'gtc-agent-01-admin'
DEST = '/home/gtcops/travelgtc-work/GTC-AI-CONTENT-CATALOG-001/office-krasnodar-20261211/source/photos'
UUID = re.compile(r'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')

def ssh(command, data=None):
    subprocess.run(['ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', REMOTE, command], input=data, check=True)

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('ids', nargs='+', help='Upload UUIDs selected in protected CRM')
    args = parser.parse_args()
    records = []
    names = set()
    for upload_id in args.ids:
        if not UUID.fullmatch(upload_id):
            parser.error('Invalid upload ID')
        entry_path = SOURCE / (upload_id + '.json')
        if entry_path.is_symlink():
            parser.error('Symlink metadata is not accepted')
        entry = json.loads(entry_path.read_text())
        if not entry.get('ready') or entry.get('groupId') != 'office-krasnodar-256':
            parser.error(f'{upload_id} is not a ready office-group file')
        extension = entry.get('extension') or 'mp4'
        if extension not in ('jpg', 'jpeg', 'png', 'webp'):
            parser.error(f'{upload_id} is not a photo')
        original_name = entry.get('originalName', '')
        if (not original_name or len(original_name) > 240 or original_name in ('.', '..')
                or '/' in original_name or '\\' in original_name
                or any(ord(char) < 32 or ord(char) == 127 for char in original_name)
                or original_name.lower() in names):
            parser.error(f'{upload_id} has an unsafe or duplicate original name')
        names.add(original_name.lower())
        source = SOURCE / (upload_id + '.mp4')
        if source.is_symlink() or not source.is_file() or source.stat().st_size != entry['size']:
            parser.error(f'{upload_id} source mismatch')
        hasher = hashlib.sha256()
        with source.open('rb') as stream:
            for block in iter(lambda: stream.read(1024 * 1024), b''):
                hasher.update(block)
        digest = hasher.hexdigest()
        if digest != entry.get('sha256'):
            parser.error(f'{upload_id} SHA-256 mismatch')
        records.append((source, {'upload_id': upload_id, 'stored_name': original_name,
                                 'original_name': original_name, 'title': entry['title'],
                                 'room': entry.get('room', ''), 'comment': entry.get('comment', ''),
                                 'size': entry['size'], 'sha256': digest, 'project_id': '0040',
                                 'group_id': entry['groupId']}))
    ssh(f'umask 077; mkdir -p {shlex.quote(DEST)}; chmod 700 {shlex.quote(DEST)}')
    for source, record in records:
        target = DEST + '/' + record['stored_name']
        quoted_target = shlex.quote(target)
        quoted_temp = shlex.quote(target + '.' + record['upload_id'] + '.tmp')
        with source.open('rb') as stream:
            subprocess.run(['ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', REMOTE,
                            f'umask 077; cat > {quoted_temp} && chmod 600 {quoted_temp} && mv {quoted_temp} {quoted_target}'],
                           stdin=stream, check=True)
        remote_hash = subprocess.check_output(['ssh', '-o', 'BatchMode=yes', REMOTE, 'sha256sum ' + quoted_target], text=True).split()[0]
        if remote_hash != record['sha256']:
            raise RuntimeError(f'Remote hash mismatch: {record["upload_id"]}')
    manifest = {'task_id': 'GTC-AI-CONTENT-CATALOG-001', 'project_id': '0040',
                'group_id': 'office-krasnodar-256', 'transferred_at': datetime.now(timezone.utc).isoformat(),
                'files': [record for _, record in records], 'paid_generation_started': False}
    target = DEST + '/manifest-' + datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ') + '.json'
    quoted_target = shlex.quote(target)
    quoted_temp = shlex.quote(target + '.tmp')
    ssh(f'umask 077; cat > {quoted_temp} && chmod 600 {quoted_temp} && mv {quoted_temp} {quoted_target}',
        json.dumps(manifest, ensure_ascii=False, indent=2).encode() + b'\n')
    print(f'Transferred {len(records)} verified files and manifest to {REMOTE}:{target}')

if __name__ == '__main__':
    main()
