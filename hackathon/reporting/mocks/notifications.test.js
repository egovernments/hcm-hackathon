const assert = require("node:assert/strict");
const http = require("node:http");
const { after, before, beforeEach, test } = require("node:test");
const remember = require("./notifications");

const ONE = "11111111-2222-4333-8444-000000000001";
const TWO = "11111111-2222-4333-8444-000000000002";
const listen = (server) => new Promise((done) => server.listen(0, "127.0.0.1", () => done(`http://127.0.0.1:${server.address().port}`)));

let mock;
let mockUrl;
let front;
let url;
let refuse;

before(async () => {
  // As the real mock: the same two unread rows every time.
  mock = http.createServer((req, res) => {
    req.resume().on("end", () => {
      res.statusCode = refuse ? 400 : 200;
      res.end(JSON.stringify(refuse ? { Errors: [{ code: "INVALID_REQUEST" }] } : { notifications: [{ id: ONE }, { id: TWO }], totalCount: 2, unreadCount: 2 }));
    });
  });
  mockUrl = await listen(mock);
});

beforeEach(async () => {
  refuse = false;
  front?.close();
  const handlers = remember(mockUrl);
  front = http.createServer((req, res) => handlers.find(({ path }) => path === req.url).middleware(req, res, () => res.writeHead(404).end()));
  url = await listen(front);
});

after(() => {
  front.close();
  mock.close();
});

const post = async (path, body, uuid = "user-a") => {
  const response = await fetch(`${url}/report-service/v1/notifications/${path}`, {
    method: "POST",
    body: JSON.stringify({ RequestInfo: { apiId: "test", userInfo: { uuid } }, ...body }),
  });
  return { status: response.status, body: await response.json() };
};
const search = async (criteria = {}, uuid) => (await post("_search", { criteria }, uuid)).body;

test("a notification marked as read stays read", async () => {
  assert.equal((await search()).unreadCount, 2);
  await post("_acknowledge", { ids: [ONE] });
  const { notifications, unreadCount } = await search();
  assert.equal(unreadCount, 1);
  assert.ok(notifications.find(({ id }) => id === ONE).readAt);
  assert.equal(notifications.find(({ id }) => id === TWO).readAt, undefined);
});

test("unreadOnly leaves out what was read", async () => {
  await post("_acknowledge", { ids: [ONE] });
  const { notifications, totalCount } = await search({ unreadOnly: true });
  assert.deepEqual(notifications.map(({ id }) => id), [TWO]);
  assert.equal(totalCount, 1);
});

test("marking a read row again keeps the first time", async () => {
  await post("_acknowledge", { ids: [ONE] });
  const first = (await search()).notifications[0].readAt;
  await new Promise((done) => setTimeout(done, 5));
  await post("_acknowledge", { ids: [ONE] });
  assert.equal((await search()).notifications[0].readAt, first);
});

test("one user's reading does not change another's", async () => {
  await post("_acknowledge", { ids: [ONE, TWO] });
  assert.equal((await search({}, "user-b")).unreadCount, 2);
});

test("a refusal of the mock passes through and marks nothing", async () => {
  refuse = true;
  const refused = await post("_acknowledge", { ids: [ONE] });
  assert.equal(refused.status, 400);
  assert.equal(refused.body.Errors[0].code, "INVALID_REQUEST");
  refuse = false;
  assert.equal((await search()).unreadCount, 2);
});
