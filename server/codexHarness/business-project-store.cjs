"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { ProjectStore, normalized } = require("./project-store.cjs");

const terminal = new Set(["completed", "failed", "interrupted"]);
const ongoing = new Set(["starting", "running", "approval", "stopping", "reconciling"]);
const emptyTiming = () => ({ elapsedMs: 0, status: "idle", activeSince: null });
const bad = (message, httpStatus = 400) => Object.assign(Error(message), { httpStatus });

function closeInterval(timing, at) {
  if (timing.activeSince === null) return;
  timing.elapsedMs += Math.max(0, at - timing.activeSince);
  timing.activeSince = null;
}

class BusinessProjectStore extends ProjectStore {
  constructor({ dataDir, workCwd, now = Date.now } = {}) {
    super(dataDir);
    this.dir = path.join(this.dir, "project-ai");
    this.file = path.join(this.dir, "projects-and-topics.jsonl");
    this.ownersDir = path.join(this.dir, "thread-owners");
    this.timingFailures = new Map();
    this.workCwd = workCwd;
    this.now = now;
    this.owner = randomUUID();
  }

  read() {
    if (!fs.existsSync(this.file)) return { version: 1, projects: [], threads: {} };
    let data;
    try { data = require("../jsonl.cjs").read(this.file); }
    catch { throw Error("项目 AI 记录无法读取，已保留原文件"); }
    if (data?.version !== 1 || !Array.isArray(data.projects) || !data.threads ||
        typeof data.threads !== "object" || Array.isArray(data.threads)) {
      throw Error("项目 AI 记录格式无效，已保留原文件");
    }
    return data;
  }

  context(eggistProjectId, name, kind) {
    if (typeof eggistProjectId !== "string" || !eggistProjectId.trim() || eggistProjectId.length > 200 ||
        typeof name !== "string" || !name.trim() || name.length > 120 || !["chat", "work"].includes(kind)) {
      throw bad("请提供有效的 Eggist 项目编号、名称和聊天类型");
    }
    name = name.trim();
    const data = this.read();
    let project = data.projects.find(item => item.eggistProjectId === eggistProjectId && item.kind === kind);
    if (kind === "work") {
      if (!normalized(this.workCwd) || !fs.statSync(this.workCwd, { throwIfNoEntry: false })?.isDirectory()) {
        throw bad("已核实的 Work 工作目录不可用", 503);
      }
      if (project && normalized(project.cwd) !== normalized(this.workCwd)) {
        throw bad("这个项目的 Work 工作目录与当前配置不同，请核对配置", 409);
      }
    }
    if (!project) {
      const id = "workspace_" + randomUUID();
      const cwd = kind === "work" ? path.resolve(this.workCwd) : path.join(this.dir, "chat-workspaces", id);
      if (kind === "chat") fs.mkdirSync(cwd, { recursive: true });
      project = { id, name, cwd, eggistProjectId, kind };
      data.projects.push(project);
      this.write(data);
    } else if (project.name !== name) {
      project.name = name;
      this.write(data);
    }
    return project;
  }

  ownsThread(threadId) {
    if (typeof threadId !== "string" || !threadId) return false;
    if (fs.existsSync(this.ownerFile(threadId))) return true;
    // Older business snapshots can contain threads created before the ownership index.
    {
      try { this.lastKnownOwners = new Set(Object.keys(this.read().threads)); }
      catch { this.lastKnownOwners = new Set(); }
    }
    return this.lastKnownOwners.has(threadId);
  }

  ownerFile(threadId) {
    return path.join(this.ownersDir, createHash("sha256").update(threadId).digest("hex"));
  }

  threadIds(projectId) {
    return new Set(Object.entries(this.read().threads)
      .filter(([, thread]) => thread.projectId === projectId).map(([id]) => id));
  }

  threadForRun(projectId, runId) {
    return Object.entries(this.read().threads).find(([, thread]) => thread.projectId === projectId &&
      (thread.timing.runId === runId || thread.runIds?.includes(runId)))?.[0];
  }

  requireThread(projectId, threadId, data = this.read()) {
    if (!Object.hasOwn(data.threads, threadId) || data.threads[threadId].projectId !== projectId) {
      throw bad("这条聊天不属于当前项目或模式", 409);
    }
    return data.threads[threadId];
  }

  bindThread(projectId, threadId) {
    const data = this.read();
    if (Object.hasOwn(data.threads, threadId)) throw bad("无法确认新会话的独立归属", 409);
    // Reserve visibility first. A failed topic write must still keep this thread private.
    fs.mkdirSync(this.ownersDir, { recursive: true });
    const marker = this.ownerFile(threadId);
    if (fs.existsSync(marker)) throw bad("无法确认新会话的独立归属", 409);
    fs.writeFileSync(marker, "", { flag: "wx" });
    Object.defineProperty(data.threads, threadId, { enumerable: true, value: { projectId, timing: emptyTiming() } });
    this.write(data);
  }

  markTimingFailure(run) {
    this.timingFailures.set(run.threadId, run.id);
  }

  timingRecord(threadId, thread) {
    const timing = { ...thread.timing };
    if (ongoing.has(timing.status) && (timing.owner !== this.owner || this.timingFailures.get(threadId) === timing.runId)) {
      closeInterval(timing, timing.confirmedAt);
      timing.status = "reconciling";
    }
    return timing;
  }

  timing(projectId, threadId) {
    const { elapsedMs, status, activeSince } = this.timingRecord(threadId, this.requireThread(projectId, threadId));
    return { elapsedMs, status, activeSince };
  }

  needsTimingCheck(status) {
    return ongoing.has(status);
  }

  begin(run) {
    const data = this.read(), thread = this.requireThread(run.projectId, run.threadId, data);
    const previous = this.timingRecord(run.threadId, thread);
    run.priorTurnIds = new Set(thread.turnIds || (previous.turnId ? [previous.turnId] : []));
    closeInterval(previous, previous.confirmedAt);
    thread.runIds = [...(thread.runIds || (previous.runId ? [previous.runId] : [])), run.id];
    thread.timing = { elapsedMs: previous.elapsedMs, status: "starting", activeSince: null,
      owner: this.owner, runId: run.id, turnId: null, confirmedAt: this.now() };
    if(run.localTurn)thread.turns=[...run.history,run.localTurn];
    this.write(data);
    this.timingFailures.delete(run.threadId);
  }

  transition(run, status, { at = this.now(), active = status === "running", report } = {}) {
    const data = this.read(), thread = this.requireThread(run.projectId, run.threadId, data);
    const timing = thread.timing;
    if (timing.runId !== run.id || timing.owner !== this.owner || terminal.has(timing.status)) return;
    if (run.turnId && timing.turnId !== run.turnId) {
      timing.turnId = run.turnId;
      thread.turnIds = [...new Set([...(thread.turnIds || []), run.turnId])];
    }
    if (timing.activeSince === null && active) timing.activeSince = at;
    if (!active) closeInterval(timing, at);
    timing.status = status;
    if(run.localTurn && terminal.has(status)){
      const turn=run.localTurn;
      turn.status=status;
      if(status==="failed")turn.error={message:report};
      thread.turns[thread.turns.length-1]=turn;
    }
    if (terminal.has(status) && report) this.saveReport?.(thread, run, report);
    timing.confirmedAt = Math.max(at, timing.confirmedAt);
    this.write(data);
  }

  checkpoint(run, at = this.now()) {
    run.lastObservedAt = Math.max(at, run.lastObservedAt || 0);
    if (at - (run.lastCheckpoint ?? 0) < 1000) return;
    run.lastCheckpoint = at;
    const data = this.read(), timing = this.requireThread(run.projectId, run.threadId, data).timing;
    if (timing.owner !== this.owner || timing.runId !== run.id || timing.activeSince === null) return;
    timing.confirmedAt = Math.max(at, timing.confirmedAt);
    this.write(data);
  }

  confirmedAt(run) {
    const { confirmedAt } = this.requireThread(run.projectId, run.threadId).timing;
    return Math.max(confirmedAt, run.lastObservedAt || 0);
  }

  reconcile(projectId, threadId, turns) {
    const data = this.read(), thread = this.requireThread(projectId, threadId, data);
    const timing = this.timingRecord(threadId, thread);
    if (!ongoing.has(timing.status)) return;
    const turn = timing.turnId ? turns.find(item => item.id === timing.turnId) : turns.find(item =>
      item.items?.some(message => message.type === "userMessage" &&
        (message.id === timing.runId || message.clientUserMessageId === timing.runId)));
    if (!terminal.has(turn?.status)) return;
    closeInterval(timing, timing.confirmedAt);
    thread.turnIds = [...new Set([...(thread.turnIds || []), turn.id])];
    timing.turnId = turn.id;
    timing.status = turn.status;
    thread.timing = timing;
    this.write(data);
    this.timingFailures.delete(threadId);
  }
}

module.exports = { BusinessProjectStore };
