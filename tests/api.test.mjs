import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { createLanLinkServer } from "../server/src/app.mjs";
import { makeTempDir, rmDir, apiClient, connectWs, login } from "./helpers.mjs";

let app, api, base, dataDir;
const adminPassword = "Admin#123";
const tokens = {};
const users = {};
const state = {};
let admin, alice, bob, carol, dave;

beforeAll(async () => {
  dataDir = makeTempDir("lanlink-api-");
  app = await createLanLinkServer({ port: 0, hostname: "127.0.0.1", dataDir, adminPassword, quiet: true, autoStopOnSignal: false });
  base = "http://127.0.0.1:" + app.port;
  api = apiClient(base);
  const r = await api.request("/api/auth/login", { method: "POST", json: { username: "admin", password: adminPassword, deviceName: "admin-test" } });
  expect(r.status).toBe(200);
  admin = r.data.user; tokens.admin = r.data.token;
  expect(admin.mustChangePassword).toBe(true);
});
afterAll(async () => {
  if (app) await app.stop();
  if (dataDir) rmDir(dataDir);
});

describe("LANLink server API", () => {
  test("health and public config", async () => {
    const h = await api.request("/api/health");
    expect(h.status).toBe(200); expect(h.data.ok).toBe(true);
    const c = await api.request("/api/public/config");
    expect(c.data.mode).toBe("enterprise"); expect(c.data.allowRegistration).toBe(false);
    expect(c.data.sensitiveWords).toBeUndefined();
    const me = await api.request("/api/me", { token: tokens.admin });
    expect(me.status).toBe(200); expect(me.data.user.username).toBe("admin");
    expect((await api.request("/api/me")).status).toBe(401);
  });

  test("admin builds departments and users", async () => {
    let r = await api.request("/api/admin/departments", { method: "POST", token: tokens.admin, json: { name: "技术部" } });
    expect(r.status).toBe(200); state.tech = r.data.department.id;
    r = await api.request("/api/admin/departments", { method: "POST", token: tokens.admin, json: { name: "前端组", parentId: state.tech } });
    expect(r.status).toBe(200); state.frontend = r.data.department.id;
    const people = [["alice", "alice123", "小艾"], ["bob", "bob1234", "小博"], ["carol", "carol123", "小卡"]];
    for (const [name, pass, nick] of people) {
      const cr = await api.request("/api/admin/users", { method: "POST", token: tokens.admin, json: { username: name, password: pass, nickname: nick, departmentId: state.frontend, title: "工程师" } });
      expect(cr.status).toBe(200);
      users[name] = cr.data.user;
    }
    alice = users.alice; bob = users.bob; carol = users.carol;
    const org = await api.request("/api/org", { token: tokens.admin });
    expect(org.data.departments.length).toBe(2); expect(org.data.users.length).toBe(4);
    expect(org.data.users.find((u) => u.username === "alice").departmentName).toBe("前端组");
    expect((await api.request("/api/admin/settings", { token: tokens.admin })).data.sensitiveWords.length).toBeGreaterThan(0);
  });

  test("registration gated, then community registration works", async () => {
    let r = await api.request("/api/auth/register", { method: "POST", json: { username: "dave", password: "dave123", nickname: "小戴" } });
    expect(r.status).toBe(403);
    r = await api.request("/api/admin/settings", { method: "PUT", token: tokens.admin, json: { mode: "community", allowRegistration: true } });
    expect(r.status).toBe(200); expect(r.data.mode).toBe("community");
    r = await api.request("/api/auth/register", { method: "POST", json: { username: "dave", password: "dave123", nickname: "小戴", deviceName: "dave-phone" } });
    expect(r.status).toBe(200); tokens.dave = r.data.token; dave = r.data.user;
    expect(dave.role).toBe("member");
    expect((await api.request("/api/auth/register", { method: "POST", json: { username: "dave", password: "dave123" } })).status).toBe(409);
    await api.request("/api/admin/settings", { method: "PUT", token: tokens.admin, json: { allowRegistration: false } });
  });

  test("passwords, profile, preferences and session logout", async () => {
    let r = await api.request("/api/auth/login", { method: "POST", json: { username: "alice", password: "alice123", deviceName: "alice-desktop" } });
    expect(r.status).toBe(200); tokens.alice = r.data.token; tokens.alice = r.data.token;
    tokens.alice = r.data.token; alice = r.data.user;
    r = await api.request("/api/auth/login", { method: "POST", json: { username: "alice", password: "alice123", deviceName: "alice-laptop" } });
    expect(r.status).toBe(200); const secondAlice = r.data.token;
    r = await api.request("/api/auth/login", { method: "POST", json: { username: "bob", password: "bob1234", deviceName: "bob-desktop" } });
    tokens.bob = r.data.token; bob = r.data.user;
    r = await api.request("/api/auth/login", { method: "POST", json: { username: "carol", password: "carol123", deviceName: "carol-desktop" } });
    tokens.carol = r.data.token; carol = r.data.user;
    expect((await api.request("/api/admin/settings", { token: tokens.alice })).status).toBe(403);

    r = await api.request("/api/me", { method: "PUT", token: tokens.alice, json: { nickname: "小艾同学", signature: "今天也要加油", avatar: "" } });
    expect(r.status).toBe(200); expect(r.data.user.nickname).toBe("小艾同学");
    r = await api.request("/api/me/preferences", { method: "PUT", token: tokens.alice, json: { notifySound: false, notifyDesktop: true } });
    expect(r.data.user.notifySound).toBe(false);
    r = await api.request("/api/me/password", { method: "PUT", token: tokens.alice, json: { oldPassword: "wrong", newPassword: "alice456" } });
    expect(r.status).toBe(400);
    r = await api.request("/api/me/password", { method: "PUT", token: tokens.alice, json: { oldPassword: "alice123", newPassword: "alice456" } });
    expect(r.status).toBe(200);
    expect((await api.request("/api/me", { token: secondAlice })).status).toBe(401);
    expect((await api.request("/api/auth/login", { method: "POST", json: { username: "alice", password: "alice123" } })).status).toBe(401);
    r = await api.request("/api/auth/login", { method: "POST", json: { username: "alice", password: "alice456", deviceName: "alice-desktop" } });
    expect(r.status).toBe(200); tokens.alice = r.data.token;
    // extra login to test logout-others
    r = await api.request("/api/auth/login", { method: "POST", json: { username: "alice", password: "alice456", deviceName: "alice-extra" } });
    const extra = r.data.token;
    r = await api.request("/api/auth/logout-others", { method: "POST", token: tokens.alice });
    expect(r.status).toBe(200);
    expect((await api.request("/api/me", { token: extra })).status).toBe(401);
    expect((await api.request("/api/me", { token: tokens.alice })).status).toBe(200);
  });

  test("direct conversation, text, censor, reply, read receipts", async () => {
    let r = await api.request("/api/conversations/direct", { method: "POST", token: tokens.alice, json: { userId: bob.id } });
    expect(r.status).toBe(200); state.direct = r.data.conversation.id;
    expect(r.data.conversation.type).toBe("direct");
    r = await api.request("/api/conversations/direct", { method: "POST", token: tokens.bob, json: { userId: alice.id } });
    expect(r.data.conversation.id).toBe(state.direct);
    r = await api.request("/api/conversations/" + state.direct + "/messages", { method: "POST", token: tokens.alice, json: { type: "text", content: "你好 Bob，你是傻瓜吗？" } });
    expect(r.status).toBe(200); expect(r.data.message.filtered).toBe(true); expect(r.data.message.content).not.toContain("傻瓜");
    state.directMsg = r.data.message.id;
    r = await api.request("/api/conversations/" + state.direct + "/messages", { token: tokens.alice });
    expect(r.data.messages.length).toBe(1); expect(r.data.messages[0].readCount).toBe(0);
    r = await api.request("/api/conversations/" + state.direct + "/messages", { method: "POST", token: tokens.bob, json: { type: "text", content: "我收到了", replyToId: state.directMsg } });
    expect(r.status).toBe(200); expect(r.data.message.replyTo.id).toBe(state.directMsg);
    state.replyMsg = r.data.message.id;
    r = await api.request("/api/conversations/" + state.direct + "/messages", { token: tokens.alice });
    expect(r.data.messages.length).toBe(2);
    expect(r.data.messages[0].readCount).toBe(1);
    expect(r.data.messages[1].readCount).toBe(0);
    r = await api.request("/api/conversations/" + state.direct + "/read", { method: "POST", token: tokens.bob });
    expect(r.status).toBe(200);
    r = await api.request("/api/conversations/" + state.direct + "/messages", { token: tokens.alice });
    expect(r.data.messages[0].readCount).toBe(1);
    r = await api.request("/api/conversations/" + state.direct + "/read", { method: "POST", token: tokens.alice });
    r = await api.request("/api/conversations", { token: tokens.alice });
    const d = r.data.conversations.find((c) => c.id === state.direct);
    expect(d.unread).toBe(0); expect(d.pinned).toBe(false); expect(d.peer.id).toBe(bob.id);
    r = await api.request("/api/conversations/" + state.direct + "/settings", { method: "PUT", token: tokens.alice, json: { pinned: true, muted: true } });
    expect(r.data.conversation.pinned).toBe(true); expect(r.data.conversation.muted).toBe(true);
    r = await api.request("/api/messages/" + state.directMsg + "/revoke", { method: "POST", token: tokens.alice });
    expect(r.status).toBe(200); expect(r.data.message.revokedAt).toBeTruthy();
    r = await api.request("/api/conversations/" + state.direct + "/messages", { token: tokens.bob });
    const revReply = r.data.messages.find((m) => m.id === state.replyMsg);
    expect(revReply.replyTo.revokedAt).toBeTruthy();
  });

  test("group creation, members, mentions, permissions, mute and roles", async () => {
    let r = await api.request("/api/conversations/group", { method: "POST", token: tokens.admin, json: { name: "研发讨论组", memberIds: [alice.id, bob.id] } });
    expect(r.status).toBe(200); state.group = r.data.conversation.id;
    r = await api.request("/api/conversations/" + state.group, { token: tokens.alice });
    expect(r.status).toBe(200); expect(r.data.members.length).toBe(3); expect(r.data.myRole).toBe("member");
    r = await api.request("/api/conversations/" + state.group + "/messages", { method: "POST", token: tokens.admin, json: { type: "text", content: "大家好 @小艾", mentions: [alice.id, bob.id, 99999] } });
    expect(r.status).toBe(200); expect(r.data.message.mentions.sort()).toEqual([alice.id, bob.id].sort());
    state.groupMsg = r.data.message.id;
    r = await api.request("/api/conversations/" + state.group + "/messages", { token: tokens.alice });
    expect(r.data.messages.length).toBe(2);
    await api.request("/api/conversations/" + state.group + "/read", { method: "POST", token: tokens.alice });
    await api.request("/api/conversations/" + state.group + "/read", { method: "POST", token: tokens.bob });
    r = await api.request("/api/conversations/" + state.group + "/messages", { token: tokens.admin });
    expect(r.data.messages[r.data.messages.length - 1].readCount).toBe(2);

    r = await api.request("/api/conversations/" + state.group + "/members", { method: "POST", token: tokens.alice, json: { userIds: [carol.id] } });
    expect(r.status).toBe(403);
    r = await api.request("/api/conversations/" + state.group + "/members", { method: "POST", token: tokens.admin, json: { userIds: [carol.id] } });
    expect(r.status).toBe(200); expect(r.data.added[0].id).toBe(carol.id);
    expect((await api.request("/api/conversations/" + state.group, { token: tokens.carol })).status).toBe(200);

    r = await api.request("/api/conversations/" + state.group + "/members/" + alice.id + "/mute", { method: "PUT", token: tokens.admin, json: { minutes: 5 } });
    expect(r.status).toBe(200);
    r = await api.request("/api/conversations/" + state.group + "/messages", { method: "POST", token: tokens.alice, json: { type: "text", content: "我还能说话吗" } });
    expect(r.status).toBe(403); expect(r.data.error.code).toBe("MUTED");
    r = await api.request("/api/conversations/" + state.group + "/members/" + alice.id + "/mute", { method: "PUT", token: tokens.admin, json: { minutes: 0 } });
    expect(r.status).toBe(200);
    r = await api.request("/api/conversations/" + state.group + "/messages", { method: "POST", token: tokens.alice, json: { type: "text", content: "现在可以说话了" } });
    expect(r.status).toBe(200);
    r = await api.request("/api/conversations/" + state.group, { method: "PUT", token: tokens.admin, json: { mutedAll: true, announcement: "周五下午三点评审" } });
    expect(r.data.conversation.mutedAll).toBe(true); expect(r.data.conversation.announcement).toBe("周五下午三点评审");
    r = await api.request("/api/conversations/" + state.group + "/messages", { method: "POST", token: tokens.bob, json: { type: "text", content: "全员禁言下不能说话" } });
    expect(r.status).toBe(403); expect(r.data.error.code).toBe("MUTED_ALL");
    r = await api.request("/api/conversations/" + state.group + "/messages", { method: "POST", token: tokens.admin, json: { type: "text", content: "管理员可以发言" } });
    expect(r.status).toBe(200);
    await api.request("/api/conversations/" + state.group, { method: "PUT", token: tokens.admin, json: { mutedAll: false } });
    r = await api.request("/api/conversations/" + state.group + "/messages", { method: "POST", token: tokens.bob, json: { type: "text", content: "Bob 也发言了" } });
    expect(r.status).toBe(200);

    r = await api.request("/api/conversations/" + state.group + "/members/" + bob.id + "/role", { method: "PUT", token: tokens.admin, json: { role: "admin" } });
    expect(r.status).toBe(200);
    r = await api.request("/api/conversations/" + state.group + "/members/" + bob.id + "/role", { method: "PUT", token: tokens.alice, json: { role: "admin" } });
    expect(r.status).toBe(403);
    // bob is group admin, can revoke alice's message but not admin's? group admin may revoke any member message incl admin's
    r = await api.request("/api/conversations/" + state.group + "/messages", { token: tokens.alice });
    const aliceMsg = r.data.messages.find((m) => m.senderId === alice.id && !m.revokedAt);
    r = await api.request("/api/messages/" + aliceMsg.id + "/revoke", { method: "POST", token: tokens.bob });
    expect(r.status).toBe(200);
    // alice (plain member) cannot revoke bob's message
    r = await api.request("/api/conversations/" + state.group + "/messages", { token: tokens.alice });
    const bobMsg = r.data.messages.find((m) => m.senderId === bob.id);
    expect((await api.request("/api/messages/" + bobMsg.id + "/revoke", { method: "POST", token: tokens.alice })).status).toBe(403);

    r = await api.request("/api/conversations/" + state.group + "/members/" + carol.id, { method: "DELETE", token: tokens.admin });
    expect(r.status).toBe(200);
    expect((await api.request("/api/conversations/" + state.group + "/messages", { token: tokens.carol })).status).toBe(403);
  });

  test("search, history pagination, admin group overview", async () => {
    let r = await api.request("/api/conversations/" + state.group + "/messages?search=" + encodeURIComponent("可以"), { token: tokens.admin });
    expect(r.status).toBe(200); expect(r.data.messages.length).toBeGreaterThan(0);
    r = await api.request("/api/conversations/" + state.group + "/messages?limit=2", { token: tokens.admin });
    expect(r.data.messages.length).toBe(2); expect(r.data.hasMoreBefore).toBe(true);
    const oldest = r.data.messages[0].id;
    r = await api.request("/api/conversations/" + state.group + "/messages?limit=2&before=" + oldest, { token: tokens.admin });
    expect(r.data.messages.length).toBeGreaterThan(0); expect(r.data.messages[0].id).toBeLessThan(oldest);
    r = await api.request("/api/admin/groups", { token: tokens.admin });
    expect(r.status).toBe(200); const g = r.data.groups.find((x) => x.id === state.group);
    expect(g.memberCount).toBe(3); expect(g.ownerName).toBe("超级管理员");
    expect((await api.request("/api/admin/groups", { token: tokens.alice })).status).toBe(403);
  });

  test("file upload, inline preview headers, range, media message", async () => {
    const png = Uint8Array.from([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82]);
    let r = await api.request("/api/files", { method: "POST", token: tokens.alice, headers: { "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent("测试图.png"), "X-File-Mime": "image/png" }, body: png });
    expect(r.status).toBe(200); state.file = r.data; expect(r.data.name).toBe("测试图.png"); expect(r.data.size).toBe(png.length);
    r = await api.request("/api/files/" + state.file.id + "/content?token=" + encodeURIComponent(tokens.bob), { raw: true });
    expect(r.status).toBe(200); expect(r.headers.get("content-type")).toBe("image/png"); expect(r.headers.get("content-disposition")).toContain("inline");
    expect(new Uint8Array(r.data)[0]).toBe(137);
    r = await api.request("/api/files/" + state.file.id + "/content?download=1", { token: tokens.bob, raw: true });
    expect(r.headers.get("content-disposition")).toContain("attachment");
    r = await api.request("/api/files/" + state.file.id + "/content", { token: tokens.bob, headers: { Range: "bytes=0-3" }, raw: true });
    expect(r.status).toBe(206); expect(new Uint8Array(r.data).length).toBe(4); expect(r.headers.get("content-range")).toContain("0-3/");
    expect((await api.request("/api/files/" + state.file.id + "/content", { raw: true })).status).toBe(401);
    r = await api.request("/api/conversations/" + state.group + "/messages", { method: "POST", token: tokens.alice, json: { type: "image", fileId: state.file.id, content: "看图" } });
    expect(r.status).toBe(200); expect(r.data.message.file.name).toBe("测试图.png");
    state.imageMsg = r.data.message.id;
    r = await api.request("/api/conversations/" + state.group + "/messages", { method: "POST", token: tokens.alice, json: { type: "file", fileId: state.file.id } });
    expect(r.status).toBe(200);
    r = await api.request("/api/conversations/" + state.group + "/messages", { method: "POST", token: tokens.bob, json: { type: "image", fileId: state.file.id } });
    expect(r.status).toBe(400);
    r = await api.request("/api/admin/settings", { method: "PUT", token: tokens.admin, json: { maxUploadMb: 1 } });
    const big = new Uint8Array(1024 * 1024 + 10);
    r = await api.request("/api/files", { method: "POST", token: tokens.alice, headers: { "Content-Type": "application/octet-stream", "X-File-Name": "big.bin", "X-File-Mime": "application/octet-stream" }, body: big });
    expect(r.status).toBe(413);
    await api.request("/api/admin/settings", { method: "PUT", token: tokens.admin, json: { maxUploadMb: 50 } });
  });

  test("friendships and friend-only-group restriction", async () => {
    let r = await api.request("/api/friends/requests", { method: "POST", token: tokens.dave, json: { userId: alice.id } });
    expect(r.status).toBe(200); expect(r.data.status).toBe("pending");
    r = await api.request("/api/friends", { token: tokens.alice });
    expect(r.data.incoming.length).toBe(1); const reqId = r.data.incoming[0].requestId;
    expect((await api.request("/api/friends/requests/" + reqId + "/accept", { method: "POST", token: tokens.alice })).status).toBe(200);
    r = await api.request("/api/friends", { token: tokens.alice });
    expect(r.data.friends.some((f) => f.id === dave.id)).toBe(true);
    r = await api.request("/api/admin/settings", { method: "PUT", token: tokens.admin, json: { friendOnlyGroupMembers: true } });
    r = await api.request("/api/friends/requests", { method: "POST", token: tokens.dave, json: { userId: bob.id } });
    expect(r.status).toBe(403); expect(r.data.error.code).toBe("FRIEND_SCOPE");
    await api.request("/api/admin/settings", { method: "PUT", token: tokens.admin, json: { friendOnlyGroupMembers: false } });
    r = await api.request("/api/friends/" + alice.id, { method: "DELETE", token: tokens.dave });
    expect(r.status).toBe(200);
    r = await api.request("/api/friends", { token: tokens.alice });
    expect(r.data.friends.some((f) => f.id === dave.id)).toBe(false);
  });

  test("ban blocks login and existing tokens; unban restores login", async () => {
    let r = await api.request("/api/admin/users/" + dave.id + "/ban", { method: "POST", token: tokens.admin, json: { banned: true, reason: "测试违规" } });
    expect(r.status).toBe(200); expect(r.data.user.banned).toBe(true);
    const afterBan = await api.request("/api/me", { token: tokens.dave });
    expect([401, 403]).toContain(afterBan.status);
    r = await api.request("/api/auth/login", { method: "POST", json: { username: "dave", password: "dave123" } });
    expect(r.status).toBe(403);
    r = await api.request("/api/admin/users/" + dave.id + "/ban", { method: "POST", token: tokens.admin, json: { banned: false } });
    expect(r.status).toBe(200);
    r = await api.request("/api/auth/login", { method: "POST", json: { username: "dave", password: "dave123" } });
    expect(r.status).toBe(200); tokens.dave = r.data.token;
    expect((await api.request("/api/admin/users/" + admin.id + "/ban", { method: "POST", token: tokens.admin, json: { banned: true } })).status).toBe(400);
  });

  test("websocket presence, message events, read receipts, calls", async () => {
    const wsB = await connectWs(base, tokens.admin);
    await wsB.next("hello");
    const wsA = await connectWs(base, tokens.alice);
    await wsA.next("hello");
    const pres = await wsB.next((m) => m.type === "presence:update" && m.userId === alice.id && m.online === true);
    expect(pres.online).toBe(true);
    let r = await api.request("/api/conversations/" + state.direct + "/messages", { method: "POST", token: tokens.bob, json: { type: "text", content: "socket hello" } });
    expect(r.status).toBe(200); const newMsg = r.data.message;
    const evA = await wsA.next((m) => m.type === "message:new" && m.message.id === newMsg.id);
    expect(evA.message.content).toBe("socket hello");
    await api.request("/api/conversations/" + state.direct + "/read", { method: "POST", token: tokens.alice });
    const readEv = await wsA.next((m) => m.type === "conversation:read" && m.conversationId === state.direct && m.userId === alice.id);
    expect(readEv.lastReadId).toBe(newMsg.id);

    wsA.send({ type: "call:invite", callId: "call-test-1", toUserId: admin.id, mode: "video" });
    const invite = await wsB.next((m) => m.type === "call:invite" && m.callId === "call-test-1");
    expect(invite.mode).toBe("video"); expect(invite.fromUserId).toBe(alice.id);
    await wsA.next((m) => m.type === "call:ringing" && m.callId === "call-test-1");
    wsB.send({ type: "call:accept", callId: "call-test-1" });
    await wsA.next((m) => m.type === "call:accepted" && m.callId === "call-test-1");
    wsA.send({ type: "call:offer", callId: "call-test-1", sdp: { type: "offer", sdp: "v=0" } });
    const offer = await wsB.next((m) => m.type === "call:offer" && m.callId === "call-test-1");
    expect(offer.sdp.sdp).toBe("v=0");
    wsB.send({ type: "call:answer", callId: "call-test-1", sdp: { type: "answer", sdp: "v=0" } });
    await wsA.next((m) => m.type === "call:answer" && m.callId === "call-test-1");
    wsA.send({ type: "call:ice", callId: "call-test-1", candidate: { candidate: "candidate:test" } });
    await wsB.next((m) => m.type === "call:ice" && m.callId === "call-test-1");
    wsB.send({ type: "call:end", callId: "call-test-1", reason: "hangup" });
    await wsA.next((m) => m.type === "call:ended" && m.callId === "call-test-1");

    wsA.send({ type: "call:invite", callId: "call-test-2", toUserId: bob.id, mode: "audio" });
    const unavail = await wsA.next((m) => m.type === "call:unavailable" && m.callId === "call-test-2");
    expect(unavail.reason).toBe("offline");

    await wsA.close();
    const off = await wsB.next((m) => m.type === "presence:update" && m.userId === alice.id && m.online === false);
    expect(off.online).toBe(false);
    await wsB.close();
  });

  test("owner leaving transfers ownership; group disband and create-group setting", async () => {
    let r = await api.request("/api/conversations/group", { method: "POST", token: tokens.alice, json: { name: "临时项目组", memberIds: [bob.id, carol.id] } });
    expect(r.status).toBe(200); const temp = r.data.conversation.id;
    r = await api.request("/api/conversations/" + temp + "/members/" + alice.id, { method: "DELETE", token: tokens.alice });
    expect(r.status).toBe(200); expect(r.data.left).toBe(true);
    r = await api.request("/api/conversations/" + temp, { token: tokens.bob });
    expect(r.status).toBe(200); expect(r.data.myRole).toBe("owner"); expect(r.data.conversation.ownerId).toBe(bob.id);
    r = await api.request("/api/conversations/" + temp, { method: "DELETE", token: tokens.bob });
    expect(r.status).toBe(200);
    expect((await api.request("/api/conversations/" + temp, { token: tokens.bob })).status).toBe(404);
    r = await api.request("/api/admin/settings", { method: "PUT", token: tokens.admin, json: { allowUserCreateGroup: false } });
    r = await api.request("/api/conversations/group", { method: "POST", token: tokens.alice, json: { name: "不允许的群", memberIds: [bob.id] } });
    expect(r.status).toBe(403);
    await api.request("/api/admin/settings", { method: "PUT", token: tokens.admin, json: { allowUserCreateGroup: true } });
  });

  test("departments cycle protection and cleanup", async () => {
    let r = await api.request("/api/admin/departments/" + state.tech, { method: "PUT", token: tokens.admin, json: { parentId: state.frontend } });
    expect(r.status).toBe(400);
    r = await api.request("/api/admin/departments/" + state.frontend, { method: "DELETE", token: tokens.admin });
    expect(r.status).toBe(200);
    r = await api.request("/api/org", { token: tokens.admin });
    expect(r.data.users.find((u) => u.id === alice.id).departmentId).toBe(null);
    expect(r.data.departments.length).toBe(1);
  });
});
