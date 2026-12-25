// A manual fold's rule is dropped only when it restates an active one, never when it corrects it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { isNearDuplicateMemory } from '../src/learn/project-rules.js';

const dup = (text, other) => isNearDuplicateMemory(text, [{ id: 'r1', text: other, active: true }]);

test('an opposite instruction is never a duplicate, either way round', () => {
  for (const [a, b] of [
    ['Do not use npm for builds', 'Use npm for builds'],
    ["Don't use npm for builds", 'Always use npm for builds'],
    ['Never commit directly to the main branch', 'Commit directly to the main branch'],
    ['Using npm for builds is not allowed', 'Using npm for builds is allowed'],
    ['Use npm, not pnpm, for builds', 'Use pnpm, not npm, for builds'],
    ['Use npm instead of pnpm for builds', 'Use pnpm instead of npm for builds'],
    ['Use pnpm not npm', 'Use npm not pnpm'],
    ['Disable caching in the test environment', 'Enable caching in the test environment'],
    ['不要用 npm 构建', '用 npm 构建'],
    ['构建时不用缓存', '构建时用缓存'],
    ['提交前不要跑格式化', '提交前跑格式化'],
    ['禁止直接推送到主分支', '可以直接推送到主分支'],
    ['构建用 npm 而不是 pnpm', '构建用 pnpm 而不是 npm'],
    ['测试环境里关闭请求缓存', '测试环境里开启请求缓存'],
    ['部署之后再跑数据库迁移', '部署之前再跑数据库迁移'],
  ]) {
    assert.equal(dup(a, b), false, `${a} / ${b}`);
    assert.equal(dup(b, a), false, `${b} / ${a}`);
  }
});

test('another version, port, amount or name is never a duplicate', () => {
  for (const [a, b] of [
    ['Run the dev server on port 4000', 'Run the dev server on port 3000'],
    ['Use Node 22 for all builds', 'Use Node 20 for all builds'],
    ['Use yarn for builds', 'Use npm for builds'],
    ['开发服务器端口用 4000', '开发服务器端口用 3000'],
    ['请求缓存最多保留七天', '请求缓存最多保留三天'],
    ['订单列表页面默认用蓝色主题', '订单列表页面默认用红色主题'],
    ['依赖统一用 yarn 安装', '依赖统一用 pnpm 安装'],
  ]) {
    assert.equal(dup(a, b), false, `${a} / ${b}`);
    assert.equal(dup(b, a), false, `${b} / ${a}`);
  }
  assert.equal(dup('Use Node 22 for all builds', 'Use Node for all builds'), false, 'a version was added');
});

test('a restatement is still dropped', () => {
  for (const [a, b] of [
    ['Always use npm for builds', 'Use npm for builds'],
    ['Do not use npm for builds.', "Don't use npm for builds"],
    ['Never commit directly to the main branch', 'Do not commit directly to the main branch'],
    ['Run the unit tests before committing', 'Always run the unit tests before commit'],
    ['Use pnpm, not npm', 'Do not use npm, use pnpm'],
    ['Run the dev server on port 3000', 'The dev server runs on port 3000'],
    ['以后都用 pnpm，不要用 npm', '不要用 npm，用 pnpm'],
    ['构建统一使用 pnpm', '构建用 pnpm'],
    ['提交前必须跑一遍格式化', '提交前要跑一遍格式化'],
    ['不要直接推送到主分支', '禁止直接推送到主分支'],
    ['请求缓存最多保留三天', '请求缓存最多保留 三天。'],
  ]) assert.equal(dup(a, b), true, `${a} / ${b}`);
});
