import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { beforeEach } from 'node:test';
import { answer, mount } from './helpers/render.mjs';

const { default: PayPage } = await import('../app/page.tsx');
const plan = (code, name, price, description) => ({ code, name, description, batch_code: 'PRIVATE_UNI_27', price_paisa: String(price), period_days: 30, features: ['ai_tutor', 'mentor_priority'], registration_status: 'always_open' });
const plans = [
  plan('pro_monthly', 'Prep404 Pro Monthly', 49900, 'Full question bank, unlimited model tests, AI tutor hints, and FSRS Mistake Vault.'),
  plan('varsity_elite_season', 'Varsity Elite Season Pass', 249900, 'Text staff just rewrote.'),
];
const cohort = { code: 'bootcamp', name: 'Private University Admission Bootcamp 2027', batch_code: 'PRIVATE_UNI_27', batch_name: 'Private University 2027', plan_code: 'varsity_elite_season', plan_name: 'Varsity Elite Season Pass', effective_features: ['mistake_vault'], registration_opens_at: '2026-12-01T00:00:00.000Z', registration_closes_at: '2027-04-30T12:00:00.000Z', registration_status: 'open', allow_free_self_enroll: false };
const none = { bkashNumber: '', bkashAccountType: 'personal', nagadNumber: '', nagadAccountType: 'personal', instructions: '' };
const nagadOnly = { ...none, nagadNumber: '01700000000' };

function server({ accounts = nagadOnly, online = false, coupon } = {}) {
  const posts = [];
  const api = async (url, init) => {
    if (init?.method === 'POST') posts.push([url.split('/').slice(-2).join('/'), JSON.parse(init.body)]);
    if (url.endsWith('/billing/plans')) return answer({ plans, manualAccounts: accounts, onlineAvailable: online });
    if (url.endsWith('/billing/cohorts')) return answer({ cohorts: [cohort] });
    if (url.endsWith('/billing/me')) return answer({ entitlements: { features: [], validUntil: '' }, payments: [] });
    if (url.endsWith('/coupons/check')) return coupon();
    if (url.endsWith('/billing/checkout')) return answer({ paymentId: 'pay-1', amountPaisa: 43650, matchDiscountPaisa: 0 });
    return new Response('{}', { status: 404 });
  };
  return { api, posts };
}
async function open(options, { lang = 'en', token = 'a.e30.c', query = 'pro_monthly' } = {}) {
  localStorage.setItem('prep404_access_prefs', JSON.stringify({ lang, scale: 1, dark: false, lowData: false }));
  if (token) sessionStorage.setItem('prep404_web_pay_token', token);
  window.history.replaceState(null, '', `/?plan=${query}`);
  const { api, posts } = server(options);
  return { ui: await mount(PayPage, {}, api), posts };
}
const button = (ui, label) => [...ui.host.querySelectorAll('button')].find((b) => b.textContent.trim() === label);
const promo = (ui) => ui.host.querySelector('input.uppercase');
const good = () => answer({ coupon: { code: 'SAVE12', kind: 'percent', value: 12, discountPaisa: 6250, amountPaisa: 43650 } });
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });

test('with no receiving number, nobody is asked to send money', async () => {
  const { ui } = await open({ accounts: none });
  assert.match(ui.text(), /can’t take payments just yet/);
  assert.equal(ui.host.querySelector('#manual-form'), null);
  assert.equal(button(ui, 'Payments not open yet').disabled, true);
  await ui.click(ui.button('Pay online'));
  assert.doesNotMatch(ui.text(), /Use Send money/);
});

test('only the wallet that has a number can be chosen', async () => {
  const { ui } = await open();
  assert.equal(button(ui, 'bKash').disabled, true);
  assert.equal(button(ui, 'Nagad').getAttribute('aria-pressed'), 'true');
});

test('Pay online promises instant activation only when it is switched on', async () => {
  const off = await open();
  assert.match(off.ui.button('Pay online').textContent, /Not available yet/);
  await off.ui.unmount();
  const on = await open({ online: true });
  assert.match(on.ui.button('Pay online').textContent, /Instant activation/);
});

test('the Terms and refund policy are links', async () => {
  const { ui } = await open();
  const links = [...ui.host.querySelectorAll('a[target=_blank]')].map((a) => [a.textContent, a.href]);
  assert.deepEqual(links, [['Terms', 'https://prep404.app/terms'], ['7-day refund policy', 'https://prep404.app/refund']]);
  assert.match(ui.text(), /By paying you agree to the Terms and the 7-day refund policy\./);
});

test('plan cards show readable labels and cohort dates read day first', async () => {
  const { ui } = await open();
  assert.doesNotMatch(ui.text(), /PRIVATE_UNI/);
  assert.match(ui.text(), /Private Uni '27/);
  assert.match(ui.text(), /1 Dec 2026 – 30 Apr 2027/);
});

test('Bangla covers plan names, descriptions and cohorts, and leaves rewritten text alone', async () => {
  const { ui } = await open({}, { lang: 'bn' });
  for (const s of ['Prep404 প্রো মাসিক', 'সম্পূর্ণ প্রশ্নব্যাংক', 'প্রাইভেট বিশ্ববিদ্যালয় ভর্তি বুটক্যাম্প ২০২৭', 'ব্যাচ ও উন্মুক্ত কোহর্ট', 'Text staff just rewrote.']) assert.ok(ui.text().includes(s), s);
  for (const s of ['Pro Monthly', 'Bootcamp', 'Open Cohorts', 'Included with', 'Monthly', 'Promo']) assert.ok(!ui.text().includes(s), s);
});

test('the accessibility toolbar does not float over the page', async () => {
  const { ui } = await open();
  assert.doesNotMatch(ui.host.querySelector('[role=toolbar]').className, /\bfixed\b/);
});

test('a promo code the server accepts changes the total to the paisa and is sent with the payment', async () => {
  const { ui, posts } = await open({ coupon: good });
  await ui.fill(promo(ui), 'save12');
  await ui.click(button(ui, 'Apply'));
  assert.match(ui.text(), /SAVE12 applied: ৳62\.50 off/);
  assert.match(ui.text(), /Total today৳436\.50/);
  await ui.fill(ui.host.querySelector('#manual-form input[type=tel]'), '01712345678');
  await ui.submit(ui.host.querySelector('#manual-form'));
  await ui.settle();
  assert.equal(posts.at(-1)[1].couponCode, 'SAVE12');
});

test('changing plan drops the promo code, even one still being checked', async () => {
  let finish;
  const { ui } = await open({ coupon: () => new Promise((done) => { finish = () => done(good()); }) });
  await ui.fill(promo(ui), 'save12');
  await ui.click(button(ui, 'Apply'));
  await ui.click(ui.button('Included with'));
  finish();
  await ui.settle();
  assert.doesNotMatch(ui.text(), /SAVE12 applied/);
  assert.match(ui.text(), /Total today৳2,499/);
});

test('a refused promo code gives the reason without internal plan codes', async () => {
  const { ui } = await open({ coupon: () => new Response(JSON.stringify({ error: 'coupon_wrong_plan', message: 'this code works on: varsity_elite_season' }), { status: 409 }) });
  await ui.fill(promo(ui), 'ELITE');
  await ui.click(button(ui, 'Apply'));
  assert.match(ui.text(), /This code doesn’t work on this plan/);
});

test('?plan=elite opens an Elite plan', async () => {
  const { ui } = await open({}, { query: 'elite' });
  assert.match(ui.text(), /Upgrade to Varsity Elite Season Pass/);
});

test('the deploy workflow has no setting twice (GitHub refuses the whole file)', () => {
  for (const block of readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8').split(/\benv:/).slice(1)) {
    const keys = [...block.split(/\n\s+(?:run|- )/)[0].matchAll(/^\s+([A-Z_]+):/gm)].map((m) => m[1]);
    assert.deepEqual(keys, [...new Set(keys)]);
  }
});

test('a payment already open keeps its TrxID form: no promo change, no way out when no number is set', async () => {
  sessionStorage.setItem('prep404_web_pay_manual', JSON.stringify({ paymentId: 'pay-1', amountPaisa: 49900, matchDiscountPaisa: 0, planSlug: 'pro_monthly', wallet: 'bkash', phone: '01712345678', account: null }));
  const { ui } = await open({ accounts: none, coupon: good });
  const trx = () => ui.host.querySelector('input[aria-describedby=trx-hint]');
  assert.ok(trx());
  await ui.fill(promo(ui), 'SAVE12');
  await ui.click(button(ui, 'Apply'));
  await ui.settle();
  assert.ok(trx());
  assert.doesNotMatch(ui.text(), /SAVE12 applied/);
  assert.equal(button(ui, 'Change wallet or number'), undefined);
});

test('no payment can start while a promo code is being checked', async () => {
  let finish;
  const { ui, posts } = await open({ coupon: () => new Promise((done) => { finish = () => done(good()); }) });
  await ui.fill(ui.host.querySelector('#manual-form input[type=tel]'), '01712345678');
  await ui.fill(promo(ui), 'SAVE12');
  await ui.click(button(ui, 'Apply'));
  await ui.submit(ui.host.querySelector('#manual-form'));
  assert.deepEqual(posts.map(([url]) => url), ['coupons/check']);
  finish();
  await ui.settle();
  assert.match(ui.text(), /SAVE12 applied/);
});
