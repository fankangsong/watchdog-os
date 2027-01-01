#!/usr/bin/env node
/* Chat 前端 API 适配单测（零外部服务，mock globalThis.fetch）：
 * 运行：node --import tsx test/test-chat-stream-client.mjs
 * 覆盖：SSE 流内错误帧（HTTP 200 + finish_reason='error' + error/hermes.failed）转 onError 而非 onDone、
 *       正常流与取消帧不误报、HermesSession.source 解析、forkChatSession 请求路径与嵌套 session 解包。 */
import assert from 'node:assert/strict';
import {
  extractStreamError,
  fetchChatSessionMessages,
  fetchChatSessions,
  forkChatSession,
  streamChat,
} from '../web/api/index.ts';

let passed = 0;
function ok(name, fn) {
  fn();
  passed++;
  console.log(`PASS ${name}`);
}

function sseResponse(lines, init = {}) {
  const body = new ReadableStream({
    start(controller) {
      const enc = new TextEncoder();
      for (const l of lines) controller.enqueue(enc.encode(l));
      controller.close();
    },
  });
  return new Response(body, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
    ...init,
  });
}

ok('extractStreamError ignores normal/stop/length/cancelled frames', () => {
  assert.equal(extractStreamError({ choices: [{ delta: { content: 'hi' } }] }), null);
  assert.equal(extractStreamError({ choices: [{ delta: {}, finish_reason: 'stop' }] }), null);
  assert.equal(extractStreamError({ choices: [{ delta: {}, finish_reason: 'length' }] }), null);
  assert.equal(extractStreamError({ choices: [{ delta: {}, finish_reason: 'cancelled' }] }), null);
});

ok('extractStreamError reads top-level error message and hermes fallbacks', () => {
  assert.equal(
    extractStreamError({
      choices: [{ delta: {}, finish_reason: 'error' }],
      error: { message: 'permission_denied', type: 'AuthorityRefusal' },
      hermes: { completed: false, failed: true },
    }),
    'permission_denied'
  );
  assert.equal(
    extractStreamError({ error: 'rate limit exceeded' }),
    'rate limit exceeded'
  );
  assert.equal(
    extractStreamError({ choices: [{ delta: {}, finish_reason: 'error' }], hermes: { failed: true, error: 'model timeout' } }),
    'model timeout'
  );
  assert.ok(extractStreamError({ choices: [{ delta: {}, finish_reason: 'error' }] }));
});

const origFetch = globalThis.fetch;
try {
  // 1. 正常 SSE 流
  await (async () => {
    globalThis.fetch = async () =>
      sseResponse([
        'data: {"choices":[{"delta":{"role":"assistant"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":" world"},"finish_reason":"stop"}]}\n\n',
        'data: [DONE]\n\n',
      ]);
    let text = '';
    let done = 0;
    let err = null;
    await streamChat({
      messages: [{ role: 'user', content: 'hi' }],
      onDelta: (t) => (text += t),
      onDone: () => done++,
      onError: (e) => (err = e),
    });
    assert.equal(text, 'Hello world');
    assert.equal(done, 1);
    assert.equal(err, null);
  })();
  passed++;
  console.log('PASS streamChat normal stream calls onDone');

  // 2. Hermes permission_denied 流内失败：HTTP 200 + 1002B 风格尾帧 → onError，不触发 onDone / 全 0 usage
  await (async () => {
    globalThis.fetch = async () =>
      sseResponse([
        'data: {"id":"c1","object":"chat.completion.chunk","choices":[{"index":0,"delta":{"role":"assistant"},"finish_reason":null}]}\n\n',
        'data: {"id":"c1","object":"chat.completion.chunk","choices":[{"index":0,"delta":{},"finish_reason":"error"}],"usage":{"prompt_tokens":0,"completion_tokens":0,"total_tokens":0},"error":{"message":"permission_denied","type":"AuthorityRefusal"},"hermes":{"completed":false,"failed":true}}\n\n',
        'data: [DONE]\n\n',
      ]);
    let done = 0;
    let usageCalled = 0;
    let errMsg = '';
    await streamChat({
      messages: [{ role: 'user', content: 'hi' }],
      sessionId: '20261231_230748_35ec47fa',
      onUsage: () => usageCalled++,
      onDone: () => done++,
      onError: (e) => (errMsg = e.message),
    });
    assert.equal(errMsg, 'permission_denied');
    assert.equal(done, 0);
    assert.equal(usageCalled, 0);
  })();
  passed++;
  console.log('PASS streamChat SSE permission_denied routes to onError without onDone/usage');

  // 3. 非 2xx 错误（如 409 conflict）走 onError
  await (async () => {
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ error: { message: 'conflict admission' } }), {
        status: 409,
        headers: { 'Content-Type': 'application/json' },
      });
    let done = 0;
    let errMsg = '';
    await streamChat({
      messages: [{ role: 'user', content: 'hi' }],
      onDone: () => done++,
      onError: (e) => (errMsg = e.message),
    });
    assert.equal(errMsg, 'conflict admission');
    assert.equal(done, 0);
  })();
  passed++;
  console.log('PASS streamChat non-2xx routes to onError');

  // 4. fetchChatSessions 解析 source
  await (async () => {
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          sessions: [
            { id: '20261231_230748_35ec47fa', title: '生成2026运动年终总结朋友圈图片', source: 'telegram' },
            { id: 'api-abc', title: 'API chat', source: 'api_server' },
            { id: 'legacy-1', title: 'Legacy' },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    const list = await fetchChatSessions(50);
    assert.equal(list.length, 3);
    assert.equal(list[0].source, 'telegram');
    assert.equal(list[1].source, 'api_server');
    assert.equal(list[2].source, undefined);
  })();
  passed++;
  console.log('PASS fetchChatSessions adapts source field');

  // 5. forkChatSession 解包 { session } 并返回新会话
  await (async () => {
    let calledUrl = '';
    let calledMethod = '';
    globalThis.fetch = async (url, init) => {
      calledUrl = String(url);
      calledMethod = init?.method || 'GET';
      return new Response(
        JSON.stringify({
          object: 'hermes.session',
          session: {
            id: 'api_1798776000_abcd1234',
            source: 'api_server',
            title: '生成2026运动年终总结朋友圈图片 fork',
            parent_session_id: '20261231_230748_35ec47fa',
          },
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } }
      );
    };
    const s = await forkChatSession('20261231_230748_35ec47fa');
    assert.equal(calledUrl, './api/chat/sessions/20261231_230748_35ec47fa/fork');
    assert.equal(calledMethod, 'POST');
    assert.equal(s.id, 'api_1798776000_abcd1234');
    assert.equal(s.source, 'api_server');
  })();
  passed++;
  console.log('PASS forkChatSession unwraps session object');

  // 6. 历史工具调用与 tool 结果配对 + 过程轮归并（供 View -> Show Tool Calls 显示）
  await (async () => {
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          object: 'hermes.messages',
          data: [
            { role: 'user', content: '汇总运动数据', timestamp: 1798732700 },
            { role: 'session_meta', content: 'null', timestamp: 1798732700.5 },
            {
              role: 'assistant',
              content: '',
              reasoning: '先调两个工具',
              timestamp: 1798732701,
              tool_calls: [
                { id: 'call_1', type: 'function', function: { name: 'stats', arguments: '{"year":2026}' } },
                { id: 'call_2', type: 'function', function: { name: 'openGym', arguments: '{"limit":5}' } },
              ],
            },
            { role: 'tool', tool_call_id: 'call_1', tool_name: 'stats', content: '{"total":151}', timestamp: 1798732702 },
            { role: 'tool', tool_call_id: 'call_2', tool_name: 'openGym', content: '{"prs":4}', timestamp: 1798732703 },
            {
              role: 'assistant',
              content: '汇总完成',
              timestamp: 1798732704,
              tool_calls: JSON.stringify([
                { id: 'call_3', function: { name: 'read_file', arguments: '{"path":"a.md"}' } },
              ]),
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    const msgs = await fetchChatSessionMessages('s1');
    assert.equal(msgs.length, 2);
    assert.equal(msgs[0].role, 'user');
    const a = msgs[1];
    assert.equal(a.role, 'assistant');
    assert.equal(a.content, '汇总完成');
    assert.ok(a.reasoning.includes('先调两个工具'));
    assert.equal(a.tools.length, 3);
    assert.equal(a.tools[0].name, 'stats');
    assert.equal(a.tools[0].status, 'done');
    assert.ok(a.tools[0].args.includes('"year"'));
    assert.ok(a.tools[0].result.includes('"total":151'));
    assert.ok(a.tools[0].endedAt > a.tools[0].startedAt);
    assert.equal(a.tools[1].name, 'openGym');
    assert.ok(a.tools[1].result.includes('"prs":4'));
    assert.equal(a.tools[2].name, 'read_file');
    assert.equal(a.tools[2].result, undefined);
  })();
  passed++;
  console.log('PASS fetchChatSessionMessages pairs tool calls/results and merges process turns');
} finally {
  globalThis.fetch = origFetch;
}

console.log(`\n${passed} passed, 0 failed`);
