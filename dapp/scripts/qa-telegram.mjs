// One local QA verification, one wallet. No web form, browser token, file of
// credentials, public relay, webhook changes or Telegram message sends.
import { execFile, execFileSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { COMMUNITY_RELEASE } from '../lib/ckb/community-release-pins.mjs';
import { validateIsolatedRuntimeConfig } from '../lib/ckb/isolated-runtime.mjs';
import { reviewedCommunityRevision } from '../lib/ckb/qa-funding-upgrade-runtime.mjs';

const WALLET = '0x36495d2ce662042a50ff73e1be89227fa05ea044d84b954041e119d4a11e338b';
const HOST = '127.0.0.1';
const PORT = 19004;
const ORIGINS = new Set(['http://localhost:9004', 'http://127.0.0.1:9004']);
const TTL = 10 * 60_000;
class SetupError extends Error {}
class TemporaryNetworkError extends SetupError {}
class InvalidTokenError extends SetupError {}
const TOKEN_FORMAT = /^\d{5,16}:[\w-]{25,90}$/;
function ensure(value, message) { if (!value) throw new SetupError(message); }

// Finder launches need not inherit shell proxy variables. Read the enabled
// macOS HTTPS proxy without changing system settings or guessing a port.
export function localProxy(settings, env = {}) {
  const field = name => settings.match(new RegExp('^\\s*' + name + '\\s*:\\s*(\\S+)','m'))?.[1];
  if (field('HTTPSEnable') === '1') {
    const host = field('HTTPSProxy'), port = field('HTTPSPort');
    ensure(['127.0.0.1','localhost','::1'].includes(host) && /^\d{1,5}$/.test(port)
      && Number(port) > 0 && Number(port) <= 65535, '系统 HTTPS 代理不是本机代理。请确认本机 QA 网络配置。');
    return 'http://' + (host === '::1' ? '[::1]' : host) + ':' + port;
  }
  const proxy = env.https_proxy || env.HTTPS_PROXY;
  if (!proxy) return '';
  let url;
  try { url = new URL(proxy); } catch { /* Report only the fixed message below. */ }
  ensure(url?.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname)
    && !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash,
  '请检查终端的 HTTPS 代理设置，本工具仅支持本机 HTTP 代理。');
  return url.origin;
}

function networkRoute() {
  let settings = '';
  if (process.platform === 'darwin') {
    try {
      settings = execFileSync('/usr/sbin/scutil', ['--proxy'], {
        encoding:'utf8', timeout:3000, stdio:['ignore','pipe','ignore'],
      });
    } catch { throw new SetupError('无法读取 macOS 系统代理设置，请检查本机网络。'); }
  }
  return localProxy(settings, process.env);
}

// Keep the token out of command arguments, process environments and error
// messages. Only these read-only Telegram endpoints may receive a request.
const stages = {getMe:'核对机器人', getWebhookInfo:'检查机器人配置', getUpdates:'等待私聊验证'};
export function telegramRequest(proxy, method = '', token = '', run = execFile) {
  const stage = method ? stages[method] : '检查 Telegram 网络';
  ensure(method === '' ? token === '' : Object.hasOwn(stages, method) && TOKEN_FORMAT.test(token),
    '请求或 Token 格式不正确。');
  const args = ['-q', '--silent', '--proto', '=https', '--connect-timeout', '7', '--max-time', '20',
    '--proxy', proxy, '--noproxy', '', '--write-out', '\\n%{http_code}', '--config', '-'];
  if (method) {
    args.push('--header','Content-Type: application/json','--data-raw',
      method === 'getUpdates' ? '{"limit":100,"timeout":8}' : '{}');
  } else args.push('--output','/dev/null');
  const path = method ? 'bot' + token + '/' + method : '';
  return new Promise((resolve, reject) => {
    const fail = (message, Failure = SetupError) => reject(new Failure(stage + '失败。' + message));
    const child = run('/usr/bin/curl', args, {
      env:{}, encoding:'utf8', timeout:22000, maxBuffer:8 * 1024 * 1024,
    }, (error, stdout) => {
      if (error) {
        if (error.code === 60) return fail('Telegram 证书校验失败，请检查网络和系统时间。');
        if (error.code === 28 || error.killed) return fail('连接超时，请检查网络或本机代理后重试。', TemporaryNetworkError);
        if (error.code === 7 && proxy) return fail('无法连接本机代理，请确认代理应用正在运行。');
        if (error.code === 6) return fail('无法解析 Telegram 域名，请检查网络。');
        if ([52,55,56].includes(error.code)) return fail('网络连接已中断。', TemporaryNetworkError);
        return fail('无法建立 Telegram 连接，请检查网络和本机代理。');
      }
      const separator = stdout.lastIndexOf('\n');
      const status = Number(stdout.slice(separator + 1));
      if (separator < 0 || !Number.isInteger(status)) return fail('未收到有效响应。');
      // The public API root redirects to documentation. Never follow it.
      if (!method && [200,302].includes(status)) return resolve();
      if (method && (status === 401 || status === 404)) return fail('请核对测试机器人的 Token 是否完整有效。', InvalidTokenError);
      if (status === 409) return fail('机器人正在被其他程序使用，请改用闲置的 QA 机器人。');
      if (status === 429) return fail('请求过于频繁，请稍后再试。');
      if (status >= 500 && status <= 599) return fail('Telegram 返回 HTTP ' + status + '。', TemporaryNetworkError);
      if (status !== 200) return fail('Telegram 返回 HTTP ' + status + '，请检查代理或稍后重试。');
      let data;
      try { data = JSON.parse(stdout.slice(0, separator)); } catch { /* Never echo the body. */ }
      if (data?.ok !== true || data.result == null) return fail('未收到有效的 Telegram 响应。');
      resolve(data.result);
    });
    // curl reads this single URL via an anonymous pipe. No shell, config file,
    // ~/.curlrc, ambient debug settings, redirects or TLS exceptions.
    child.stdin.on('error', () => fail('无法启动系统网络工具。'));
    child.stdin.end('url = "https://api.telegram.org/' + path + '"\n');
  });
}

export async function readTelegram(request, notify = console.log) {
  try { return await request(); }
  catch (error) {
    if (!(error instanceof TemporaryNetworkError)) throw error;
    notify(error.message + ' 正在重试一次…');
    return request();
  }
}

function botName(value) {
  const match = /^(?:@|(?:https:\/\/)?t\.me\/)?([a-z][a-z0-9_]{1,28}bot)\/?$/i.exec(value.trim());
  const name = match?.[1].toLowerCase();
  return name === 'ckboost_bot' ? undefined : name;
}

export function checkBot(bot, expected, webhook) {
  const username = botName(expected);
  ensure(username && bot?.is_bot === true && bot.username?.toLowerCase() === username,
  '请只使用独立的 QA 机器人，并确认用户名和 Token 匹配。');
  ensure(webhook?.url === '' && Number.isInteger(webhook.pending_update_count)
    && webhook.pending_update_count < 100, '机器人已有 Webhook 或消息队列已满。请使用闲置的 QA 机器人。');
  return username;
}

export function makeChallenge(now = Date.now()) {
  return { code: randomBytes(32).toString('base64url'), issued: Math.floor(now / 1000), expiresAt: now + TTL };
}

export function proofFromUpdates(challenge, updates, now = Date.now()) {
  ensure(now < challenge.expiresAt, '本次验证过期了，请重新启动。');
  const matching = updates.map(update => update.message).filter(m =>
    m?.chat?.type === 'private' && m.from?.is_bot === false &&
    Number.isSafeInteger(m.from.id) && m.from.id > 0 && m.from.id === m.chat.id &&
    Number.isSafeInteger(m.date) && m.date >= challenge.issued && m.date <= Math.floor(now / 1000) + 10 &&
    !m.forward_origin && !m.forward_date && !m.via_bot && !m.sender_chat &&
    m.text === '/start ' + challenge.code);
  if (!matching.length) return null;
  ensure(new Set(matching.map(m => m.from.id)).size === 1, '本次验证有多个发送者，请重新启动。');
  // The actual Telegram user ID must never become public Testnet data. The
  // one-use key is discarded. Bit 62 puts the marker outside Telegram IDs.
  const digest = createHmac('sha256', randomBytes(32))
    .update([COMMUNITY_RELEASE.protocolHash, WALLET, challenge.code, matching[0].from.id].join('/')).digest();
  const chatTag = ((digest.readBigUInt64BE() & ((1n << 62n) - 1n)) | (1n << 62n)).toString();
  return { schema: 'ckboost-qa-telegram/v1', profile: COMMUNITY_RELEASE.profileHash,
    protocol: COMMUNITY_RELEASE.protocolHash, wallet: WALLET, chatTag, expiresAt: now + 30 * 60_000 };
}

export function serveProof(current, req, res) {
  const { origin, host } = req.headers;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (host !== HOST + ':' + PORT || !ORIGINS.has(origin) || req.url !== '/proof' ||
      !['GET', 'OPTIONS'].includes(req.method)) {
    res.writeHead(404).end();
    return;
  }
  res.setHeader('Access-Control-Allow-Origin', origin);
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', 'GET');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
    res.writeHead(204).end();
    return;
  }
  const valid = current && current.expiresAt > Date.now();
  res.writeHead(valid ? 200 : 409, {'Content-Type':'application/json'}).end(JSON.stringify(valid ? current : {pending:true}));
}

export async function ask(prompt, hide = false, input = process.stdin, display = process.stdout) {
  // Readline redraws the current line on macOS. Keep the instructions above it.
  display.write(prompt + '\n');
  if (hide) display.write('> ');
  const output = hide ? new Writable({write(_chunk, _encoding, done) { done(); }}) : display;
  const terminal = createInterface({input, output, terminal:true, historySize:0});
  const controller = new AbortController();
  terminal.once('close', () => controller.abort());
  try { return (await terminal.question(hide ? '' : '> ', {signal:controller.signal})).trim(); }
  finally { terminal.close(); if (hide) display.write('\n'); }
}

export async function connectBot(proxy, prompt = ask, notify = console.log, request = telegramRequest) {
  let account;
  while (true) {
    if (!account) {
      account = botName(await prompt('第 1 步  输入测试机器人的 @用户名或 t.me 链接，然后按回车。'));
      if (!account) {
        notify('请填写独立 QA 机器人的用户名，例如 @my_qa_bot。这里先不要粘贴 Token。');
        continue;
      }
    }
    const token = await prompt('第 2 步  粘贴 @' + account + ' 的测试 Token 并按回车。输入不会显示。', true);
    if (!TOKEN_FORMAT.test(token)) {
      notify(token ? 'Token 格式不完整，请重新粘贴。' : '还没有输入 Token，请粘贴后再按回车。');
      continue;
    }
    const api = method => readTelegram(() => request(proxy, method, token), notify);
    notify('正在核对机器人和私聊设置…');
    let bot;
    try { bot = await api('getMe'); }
    catch (error) {
      if (!(error instanceof InvalidTokenError)) throw error;
      notify(error.message);
      continue;
    }
    if (!bot?.is_bot || bot.username?.toLowerCase() !== account) {
      notify('Token 与机器人用户名不匹配。请重新核对两项信息。');
      account = undefined;
      continue;
    }
    return {bot:checkBot(bot, account, await api('getWebhookInfo')), api};
  }
}

async function verify(proxy) {
  const {bot, api} = await connectBot(proxy);
  const challenge = makeChallenge();
  console.log('打开下方链接，核对机器人后在私聊中点 Start。请勿转发链接。十分钟内有效。');
  console.log('https://t.me/' + bot + '?start=' + challenge.code);
  while (Date.now() < challenge.expiresAt) {
    // Deliberately omit offset and allowed_updates. Do not clear any updates or
    // change the bot's subscription, even if the wrong bot was supplied.
    const updates = await api('getUpdates');
    const proof = proofFromUpdates(challenge, updates);
    if (proof) return proof;
    ensure(updates.length < 100, '测试机器人消息队列已满，未清除任何消息。');
    if (updates.length) await new Promise(resolve => setTimeout(resolve, 2200));
  }
  throw new SetupError('本次验证过期了，请重新启动。');
}

async function main() {
  const checkOnly = process.argv.length === 3 && process.argv[2] === '--check';
  ensure(checkOnly || (process.argv.length === 2 && process.stdin.isTTY && process.stdout.isTTY),
    '请在本机终端运行，不要把 Token 作为参数或文件传入。');
  const runtime = validateIsolatedRuntimeConfig(JSON.parse(await readFile(new URL('../.qa-local/reviewer-upgrade/active-runtime.json', import.meta.url), 'utf8')));
  ensure(runtime.schema === 'ckboost-isolated-testnet-runtime/v6' && runtime.network === 'testnet' &&
    runtime.profileHash === COMMUNITY_RELEASE.profileHash && runtime.protocol.typeHash === COMMUNITY_RELEASE.protocolHash &&
    reviewedCommunityRevision(runtime) === '0x0673ed0f54bb51f7f2a0d711e30206707d2d657eabb549d23618972fa00963f7' &&
    runtime.communityAuthorization?.releaseId === COMMUNITY_RELEASE.releaseId, '此工具仅用于本机 QA v6。');
  const proxy = networkRoute();
  console.log('正在检查 Telegram 网络（' + (proxy ? '本机代理 ' + proxy : '直连') + '）…');
  await readTelegram(() => telegramRequest(proxy));
  console.log('Telegram 网络检查通过。');
  if (checkOnly) return;
  let proof = null;
  const server = createServer((req, res) => serveProof(proof, req, res));
  await new Promise((resolve, reject) => {
    server.once('error', () => reject(new SetupError('本机验证端口 19004 已被占用，请检查是否已经启动。')));
    server.listen(PORT, HOST, resolve);
  });
  try {
    console.log('CKBoost 独立测试网 · 仅验证 Account 2 (gp89)\n请使用独立测试机器人。Token 仅用于访问 Telegram，不保存。按 Ctrl+C 可退出。\n');
    proof = await verify(proxy);
    console.log('验证通过。请保留此窗口，返回 QA 页面继续。仅临时提供匿名标识，30 分钟后自动退出。');
    setTimeout(() => server.close(), Math.max(0, proof.expiresAt - Date.now()));
  } catch (error) {
    server.close();
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    if (error?.code === 'ABORT_ERR') {
      console.log('\n已取消本次验证。');
      return;
    }
    // Never print a network error, URL, update or stack containing a token.
    console.error(error instanceof SetupError ? error.message : '验证未完成。请检查 Telegram 网络和独立 QA 配置。');
    process.exitCode = 1;
  });
}
