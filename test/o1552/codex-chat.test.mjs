import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { setImmediate as settle } from 'node:timers/promises';

const source = readFileSync(new URL('../../www/js/codex-chat.js', import.meta.url), 'utf8');

function room() {
  const els = {}, sent = [], uploads = [];
  let id = 0;
  function element() {
    const events = {};
    return {
      style: {}, value: '', children: [], setAttribute() {}, focus() {}, setSelectionRange() {},
      addEventListener(k, fn) { events[k] = fn; },
      fire(k, data) { events[k](data); },
      set textContent(t) { this.children = []; this.label = t; },
      appendChild(child) { this.children.push(child); }
    };
  }
  const get = k => els[k] ||= element();
  const window = {
    SmartAttach: {}, addEventListener() {}, scrollTo() {},
    JarvisPure: { extOf: () => 'txt', attachProblem: () => '', attachMax: () => 5,
      shortName: s => s, isImage: () => false, fmtSize: String },
    OfficeBridge: {
      uuid: () => String(++id), listCodex: async () => [], codexModels: async () => null,
      uploadJarvis: async (job, idx, blob, name, part) => {
        uploads.push({job, name, part}); return {name};
      },
      sendCodex: (pass, job, text, files) => new Promise((ok, fail) => sent.push({job, text, files, ok, fail}))
    }
  };
  runInNewContext(source, { window, setTimeout() {}, clearTimeout() {}, requestAnimationFrame() {},
    MutationObserver: class { observe() {} },
    document: {getElementById: get, createElement: element, addEventListener() {}, documentElement: {}}
  });
  window.CodexChat.init({ getPass: () => 'mock', toast() {}, openScreen() {} });
  return {get, sent, uploads, attach: f => window.SmartAttach.codex([f]), send: () => get('cxSend').fire('click')};
}

test('Codex 전송 중 추가한 글과 파일은 다음 요청에 남긴다', async () => {
  const {get, sent, attach, send} = room();
  const dropped = [];
  get('cxInput').value = '첫 질문';
  attach({name:'a.txt',size:3,drop:()=>dropped.push('a')});
  send();
  get('cxInput').value = '다음 질문';
  get('cxInput').fire('input');
  attach({name:'b.txt',size:4,drop:()=>dropped.push('b')});
  send();
  await settle();
  assert.equal(sent.length,1);
  assert.equal(sent[0].files.length,1);
  sent[0].ok();
  await settle();
  assert.equal(get('cxInput').value,'다음 질문');
  assert.deepEqual(dropped,['a']);
  send();
  await settle();
  assert.equal(sent[1].files.length,1);
  assert.equal(sent[1].files[0].name,'b.txt');
});

test('Codex 재시도는 조각을 재사용하고 동명·동일 크기 교체는 새로 올린다', async () => {
  const {get, sent, uploads, attach, send} = room();
  const file = () => ({name:'memo.txt',size:4,lazySlice:async()=>({size:4})});
  attach(file());
  for (let i=0;i<2;i++) {
    send();
    await settle();
    sent[i].fail(new Error('offline'));
    await settle();
  }
  assert.equal(sent[0].job,sent[1].job);
  assert.equal(uploads.length,1);
  get('cxChips').children[0].children[2].fire('click');
  attach(file());
  send();
  await settle();
  assert.notEqual(sent[1].job,sent[2].job);
  assert.equal(uploads.length,2);
});
