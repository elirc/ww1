import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { loadTypeScript } from './helpers/load-typescript.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));


function makeFixture({ transitionCount = 1, cycleStatus = 'OPEN', decision = 'PENDING' } = {}) {
  const calls = [];
  let currentDecision = decision;
  const item = () => ({ id: 'item-1', decision: currentDecision, reviewCycle: { status: cycleStatus }, accessGrant: { id: 'grant-1' } });
  const review = {
    async findReviewItem(db, org, cycle, id) { calls.push(['find', db.name, org, cycle, id]); return item(); },
    async decideItem(db, org, id, input) {
      calls.push(['decide', db.name, org, id, input]);
      if (transitionCount !== 1) return { count: transitionCount };
      currentDecision = input.decision;
      return { count: 1 };
    },
  };
  const access = { async revokeGrant(db, org, id) { calls.push(['revoke', db.name, org, id]); } };
  const audit = { async create(db, data) { calls.push(['audit', db.name, data.action]); } };
  const runner = { async runInTransaction(fn) { return fn({ name: 'transaction' }); } };
  return { calls, review, access, audit, runner };
}

async function serviceFor(f) {
  return loadTypeScript('src/services/reviewCycleService.ts', { root, aliasRoot: root, stubs: {
    '@/src/lib/db/prisma': { prisma: { name: 'prisma' } },
    '@/src/lib/db/transaction': { prismaTransactionRunner: f.runner },
    '@/src/repositories/reviewCycleRepository': { reviewCycleRepository: f.review },
    '@/src/repositories/accessRequestRepository': { accessRequestRepository: f.access },
    '@/src/repositories/auditLogRepository': { auditLogRepository: f.audit },
  }});
}
const session = { userId: 'user-1', organizationId: 'org-1' };

test('conditional transition permits one revoke and audit for a successful revocation', async () => {
  const f = makeFixture(); const { createReviewCycleService } = await serviceFor(f);
  const result = await createReviewCycleService({ runner: f.runner, reviewCycleRepository: f.review, accessRequestRepository: f.access, auditLogRepository: f.audit })
    .decideItem(session, 'cycle-1', 'item-1', { decision: 'REVOKED', note: 'expired' });
  assert.equal(result.decision, 'REVOKED');
  assert.deepEqual(f.calls.map(c => c[0]), ['find', 'decide', 'find', 'revoke', 'audit']);
  assert.deepEqual(f.calls[1][2], 'org-1');
  assert.equal(f.calls[1][4].decision, 'REVOKED');
});

test('zero-row conditional transition becomes conflict before entitlement or audit writes', async () => {
  const f = makeFixture({ transitionCount: 0 }); const { createReviewCycleService } = await serviceFor(f);
  const service = createReviewCycleService({ runner: f.runner, reviewCycleRepository: f.review, accessRequestRepository: f.access, auditLogRepository: f.audit });
  await assert.rejects(service.decideItem(session, 'cycle-1', 'item-1', { decision: 'REVOKED' }), e => e.name === 'HttpError' && e.status === 409);
  assert.deepEqual(f.calls.map(c => c[0]), ['find', 'decide']);
});

test('closed cycles refuse the write and preserve the existing decision', async () => {
  const f = makeFixture({ cycleStatus: 'CLOSED' }); const { createReviewCycleService } = await serviceFor(f);
  const service = createReviewCycleService({ runner: f.runner, reviewCycleRepository: f.review, accessRequestRepository: f.access, auditLogRepository: f.audit });
  await assert.rejects(service.decideItem(session, 'cycle-1', 'item-1', { decision: 'CERTIFIED' }), e => e.name === 'HttpError' && e.status === 409);
  assert.deepEqual(f.calls.map(c => c[0]), ['find']);
});

test('real repository includes organization, id and PENDING in its update predicate',async()=>{
 const {reviewCycleRepository}=await loadTypeScript('src/repositories/reviewCycleRepository.ts',{root,aliasRoot:root});
 const input={decision:'CERTIFIED',decidedByUserId:'user-1',decidedAt:new Date()};let calls=0;
 const result=await reviewCycleRepository.decideItem({reviewItem:{updateMany:async arg=>{calls++;assert.deepEqual(JSON.parse(JSON.stringify(arg.where)),{organizationId:'org-1',id:'item-1',decision:'PENDING'});assert.equal(arg.data,input);return {count:0};}}},'org-1','item-1',input);
 assert.equal(result.count,0);assert.equal(calls,1);
});
test('certification returns reread result without grant revocation and preserves transaction arguments',async()=>{
 const f=makeFixture();const {createReviewCycleService}=await serviceFor(f);
 const result=await createReviewCycleService({runner:f.runner,reviewCycleRepository:f.review,accessRequestRepository:f.access,auditLogRepository:f.audit}).decideItem(session,'cycle-1','item-1',{decision:'CERTIFIED'});
 assert.equal(result.decision,'CERTIFIED');assert.deepEqual(f.calls.map(c=>c[0]),['find','decide','find','audit']);
 for(const call of f.calls)assert.equal(call[1],'transaction');
 assert.deepEqual(f.calls[0].slice(2),['org-1','cycle-1','item-1']);assert.deepEqual(f.calls[2].slice(2),['org-1','cycle-1','item-1']);assert.equal(f.calls[3][2],'review-item.certified');
});
test('decision write failure preserves error and stops reread, revocation and audit',async()=>{
 const f=makeFixture();const error=new Error('write unavailable');f.review.decideItem=async()=>{f.calls.push(['decide']);throw error;};
 const {createReviewCycleService}=await serviceFor(f);
 await assert.rejects(createReviewCycleService({runner:f.runner,reviewCycleRepository:f.review,accessRequestRepository:f.access,auditLogRepository:f.audit}).decideItem(session,'cycle-1','item-1',{decision:'REVOKED'}),e=>e===error);
 assert.deepEqual(f.calls.map(c=>c[0]),['find','decide']);
});
