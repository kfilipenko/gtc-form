import { BoundInvitationChat, type ChatInvitationService } from './chat.js';

// Dry-run gate uses the same intent router but cannot touch the real inventory or provider.
// Full allocation tests use the real store with an isolated database and synthetic codes.
const dryRun = new BoundInvitationChat({
  allocate: async () => ({status:'disabled'}),
  checkGuest: async () => ({status:'not_assigned'}),
});
export const testInvitations: ChatInvitationService = {
  async handle(question, contactId) {
    const result = await dryRun.handle(question, contactId);
    return result ? {...result, referralUrl:null, answer:'Тестовый диалог: запрос гостевого приглашения распознан. Настоящий код здесь не выдаётся, пул приглашений и статус регистрации не изменены. Выдача и повтор проверяются отдельно на синтетических кодах.'} : null;
  },
};
