import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { ask, checkBot, connectBot, localProxy, makeChallenge, proofFromUpdates, readTelegram, serveProof, telegramRequest } from './qa-telegram.mjs';

const now = Date.now();
const challenge = makeChallenge(now);
const message = {
  date:challenge.issued, chat:{type:'private', id:12345678}, from:{id:12345678, is_bot:false},
  text:'/start ' + challenge.code,
};
const check = (change = {}) => proofFromUpdates(challenge,[{message:{...message,...change}}], now);
const bot = {username:'ckboost_qa_test_bot', is_bot:true};
const idle = {url:'',pending_update_count:0};

const mac = '  HTTPSEnable : 1\n  HTTPSProxy : 127.0.0.1\n  HTTPSPort : 1087\n';
const proxy = 'http://127.0.0.1:1087';
const testToken = '123456:' + 'x'.repeat(30);
test('the prompt survives terminal line redraw and token input stays hidden', async () => {
  const input = new PassThrough(), output = new PassThrough();
  let visible = '';
  output.on('data', chunk => { visible += chunk.toString(); });
  const answer = ask('Step 1', false, input, output);
  assert.ok(visible.startsWith('Step 1\n') && visible.includes('> '));
  input.write('\r');
  assert.equal(await answer, '');
  const secret = ask('Step 2', true, input, output);
  assert.ok(visible.endsWith('Step 2\n> '));
  input.write(testToken + '\r');
  assert.equal(await secret,testToken);
  assert.ok(!visible.includes(testToken));
  const cancelled = ask('Stop',false,input,output);
  input.write('\x03');
  await assert.rejects(cancelled, {code:'ABORT_ERR'});
});

test('blank lines and typos retry the same field and accept the BotFather link', async () => {
  const answers = ['', 'bad name', '@ckboost_bot', 'https://t.me/CKBoost_QA_Test_bot/', '', 'short', testToken];
  const hidden = [], calls = [];
  const result = await connectBot(proxy, async (_, hide = false) => {
    hidden.push(hide);
    assert.ok(answers.length);
    return answers.shift();
  }, () => {}, async (_,method,token) => {
    assert.equal(token,testToken);
    calls.push(method);
    return method === 'getMe' ? bot : idle;
  });
  assert.equal(result.bot,bot.username);
  assert.deepEqual(hidden,[false,false,false,false,true,true,true]);
  assert.deepEqual(calls,['getMe','getWebhookInfo']);
});

test('invalid token is re-prompted privately and a mismatch never starts polling', async () => {
  const answers = ['@other_qa_bot', testToken, testToken, bot.username, testToken];
  const calls = [], hidden = [];
  const result = await connectBot(proxy, async (_, hide = false) => {
    hidden.push(hide);
    assert.ok(answers.length);
    return answers.shift();
  }, () => {}, (route,method,token) => {
    calls.push(method);
    if (calls.length === 1) return telegramRequest(route,method,token,mockCurl('\n401'));
    return method === 'getMe' ? bot : idle;
  });
  assert.equal(result.bot,bot.username);
  assert.deepEqual(hidden,[false,true,true,false,true]);
  assert.deepEqual(calls,['getMe','getMe','getMe','getWebhookInfo']);
});

function mockCurl(response, code = 0, inspect = () => {}) {
  return (file, args, options, done) => {
    assert.equal(file, '/usr/bin/curl');
    assert.equal(args[0], '-q');
    assert.equal(args[args.indexOf('--proxy') + 1], proxy);
    assert.equal(args[args.indexOf('--config') + 1], '-');
    assert.deepEqual(options.env, {});
    assert.ok(!JSON.stringify([args, options]).includes(testToken));
    for (const arg of ['-k','-L','--location','--insecure']) assert.ok(!args.includes(arg));
    return {stdin:{on(){}, end(line) {
      inspect(line, args);
      done(code ? Object.assign(new Error(testToken),{code}) : null, response, testToken);
    }}};
  };
}

test('uses the enabled macOS loopback proxy without any shell variables', () => {
  assert.equal(localProxy(mac), proxy);
  assert.equal(localProxy(mac.replace('Enable : 1','Enable : 0')), '');
  assert.equal(localProxy('', {https_proxy:proxy}), proxy);
  assert.throws(() => localProxy(mac.replace('127.0.0.1', 'other.test')));
  assert.throws(() => localProxy(mac.replace('1087', '70000')));
  assert.throws(() => localProxy('',{HTTPS_PROXY:'http://user:pass@127.0.0.1:8080'}));
});

test('public connectivity check needs no token and the private URL travels only via stdin', async () => {
  await telegramRequest(proxy, '', '', mockCurl('\n302',0,(line,args) => {
    assert.equal(line,'url = "https://api.telegram.org/"\n');
    assert.ok(!args.includes('--data-raw'));
  }));
  const result = await telegramRequest(proxy,'getMe',testToken,
    mockCurl(JSON.stringify({ok:true,result:bot})+'\n200',0,(line,args) => {
      assert.equal(line, 'url = "https://api.telegram.org/bot' + testToken + '/getMe"\n');
      assert.ok(args.includes('--data-raw'));
    }));
  assert.deepEqual(result,bot);
  assert.throws(() => telegramRequest(proxy,'sendMessage',testToken,mockCurl('')));
  assert.throws(() => telegramRequest(proxy,'getMe',testToken+'\nurl = "other"',mockCurl('')));
});

test('bot errors are actionable, redact all underlying response data and stop after one attempt', async () => {
  for (const [status, code, message] of [[401,0,'Token'], [409,0,'其他程序'], [429,0,'过于频繁'],
    [302,0,'HTTP 302'],[200,0,'有效的 Telegram 响应'],[0,60,'证书'],[0,7,'本机代理']]) {
    let calls = 0;
    await assert.rejects(readTelegram(() => {
      calls++;
      return telegramRequest(proxy,'getWebhookInfo',testToken,mockCurl(testToken+'\n'+status,code));
    }), error => error.message.includes(message) && !error.stack.includes(testToken));
    assert.equal(calls,1);
  }
});

test('one transient disconnect resumes the same read without resetting Telegram updates', async () => {
  let calls = 0;
  const notes = [];
  const result = await readTelegram(() => telegramRequest(proxy,'getUpdates',testToken,
    mockCurl('{"ok":true,"result":[]}\n200', calls++ === 0 ? 28 : 0, (_,args) => {
      assert.deepEqual(JSON.parse(args[args.indexOf('--data-raw')+1]),{limit:100,timeout:8});
    })), text => notes.push(text));
  assert.deepEqual(result,[]);
  assert.equal(calls,2);
  assert.equal(notes.length,1);
  assert.ok(notes[0].includes('超时') && !notes[0].includes(testToken));
});

test('requires a matching dedicated bot with an available queue', () => {
  assert.equal(checkBot(bot,'@CKBoost_QA_Test_bot',idle),bot.username);
  assert.throws(()=>checkBot({...bot,username:'ckboost_bot'},'@ckboost_bot',idle));
  assert.throws(()=>checkBot(bot,'different_bot',idle));
  assert.throws(()=>checkBot(bot,bot.username,{...idle,url:'https://example.test/'}));
  assert.throws(()=>checkBot(bot,bot.username,{...idle,pending_update_count:100}));
});

test('only a new private /start for the exact challenge can verify', () => {
  assert.match(challenge.code,/^[a-zA-Z0-9_-]{43}$/);
  assert.notEqual(makeChallenge().code,challenge.code);
  for (const change of [{text:'/start'}, {text:message.text + 'x'}, {date:challenge.issued-1},
    {chat:{type:'group',id:message.from.id}}, {chat:{type:'private',id:99}},
    {from:{...message.from,is_bot:true}}, {via_bot:{}}, {forward_origin:{}}]) {
    assert.equal(check(change), null);
  }
  assert.equal(proofFromUpdates(challenge,[{edited_message:message}], now),null);
  assert.throws(()=>proofFromUpdates(challenge,[{message}], challenge.expiresAt));
  assert.throws(()=>proofFromUpdates(challenge,[{message},{message:{...message,chat:{type:'private',id:99},from:{id:99,is_bot:false}}}],now));
});

test('the only public data is the scoped, expiring QA marker', () => {
  const first = check();
  assert.deepEqual(Object.keys(first).sort(),['chatTag','expiresAt','profile','protocol','schema','wallet']);
  assert.notEqual(first.chatTag, check().chatTag);
  assert.ok(BigInt(first.chatTag)>=2n**62n && BigInt(first.chatTag)<2n**63n);
  assert.equal(first.expiresAt,now+1800000);
  assert.ok(!JSON.stringify(first).includes(challenge.code));
});

test('the helper exposes results only to the loopback QA origin and never after expiry', () => {
  const value = check();
  const call = (overrides = {}, proof = value) => {
    const req = {headers:{origin:'http://localhost:9004', host:'127.0.0.1:19004'}, url:'/proof', method:'GET',...overrides};
    const res = {headers:{},setHeader(k,v){this.headers[k]=v;},writeHead(s){this.status=s;return this;},end(v){this.body=v;}};
    serveProof(proof,req,res);
    return res;
  };
  assert.deepEqual(JSON.parse(call().body),value);
  assert.equal(call().headers['Cache-Control'],'no-store');
  for(const headers of [{host:'127.0.0.1:19004'}, {host:'example.test',origin:'http://localhost:9004'},
    {host:'127.0.0.1:19004',origin:'https://example.test'}]) assert.equal(call({headers}).status,404);
  assert.equal(call({method:'POST'}).status,404);
  assert.equal(call({url:'/proof?preview=1'}).status,404);
  assert.equal(call({},null).status,409);
  assert.equal(call({}, {...value,expiresAt:now-1}).status,409);
});
