import {describe,test,expect,vi} from 'vitest';
import {BoundInvitationChat} from '../src/modules/ai/guestInvitations/chat.js';
import {contextualMiraQuestion} from '../src/modules/ai/miraIntent.js';
import {testInvitations} from '../src/modules/ai/guestInvitations/testMode.js';
const contact='00000000-0000-4000-8000-000000000001';
describe('personal guest invitation retries',()=>{
 test.each(['Мне дали индивидуальный код раньше, повтори его.','Повтори гостевой код','Потерял гостевой код'])('existing assignment only: %s',async question=>{
  const store={allocate:vi.fn().mockResolvedValue({status:'not_assigned'}),checkGuest:vi.fn()};
  const r=await new BoundInvitationChat(store).handle(question,contact);
  expect(r?.answer).toContain('не найдено');expect(store.allocate).toHaveBeenCalledWith(expect.any(String),false,true);expect(store.checkGuest).not.toHaveBeenCalled();
 });
 test.each(['Повтори его','Повтори код','Пришли снова'])('context: %s',async question=>{
  const resolved=contextualMiraQuestion(question,[{role:'assistant',content:'Код приглашения: [скрыт]. Гостевой доступ.'}]);
  const store={allocate:vi.fn().mockResolvedValue({status:'assigned',invitation:{code:'SYNTHETIC-ONLY',landingUrl:'https://example.test'},reused:true,checkedAt:new Date().toISOString()}),checkGuest:vi.fn()};
  expect((await new BoundInvitationChat(store).handle(resolved,contact))?.answer).toContain('SYNTHETIC-ONLY');
  expect(store.allocate).toHaveBeenCalledWith(expect.any(String),false,true);
 });
 test.each(['Повтори код','Повтори пароль','Не повторяй гостевой код','Не повтори гостевой код','Не хочу индивидуальный код','Код двухфакторной авторизации'])('does not route unrelated request: %s',async question=>{
  const store={allocate:vi.fn(),checkGuest:vi.fn()};
  expect(await new BoundInvitationChat(store).handle(contextualMiraQuestion(question,[{role:'assistant',content:'Вход в личный кабинет.'}]),contact)).toBeNull();
  expect(store.allocate).not.toHaveBeenCalled();
 });
 test('fresh request still allocates; test access never supplies a real URL/code',async()=>{
  const store={allocate:vi.fn().mockResolvedValue({status:'empty'}),checkGuest:vi.fn()};
  expect(await new BoundInvitationChat(store).handle('Дай мой Guest и подтверди регистрацию.',contact)).not.toBeNull();expect(store.allocate).toHaveBeenCalledWith(expect.any(String));
  const dry=await testInvitations.handle('Хочу гостевой доступ',contact);
  expect(dry?.answer).toContain('Настоящий код здесь не выдаётся');expect(dry?.referralUrl).toBeNull();expect(dry?.purchaseIntent).toBe(false);
 });
});
