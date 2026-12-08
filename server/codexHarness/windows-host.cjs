"use strict";

const fs = require("node:fs");
const net = require("node:net");
const {EventEmitter} = require("node:events");
const {PassThrough, Writable} = require("node:stream");
const {randomUUID} = require("node:crypto");
const {spawn} = require("node:child_process");

function readFrames(stream, receive, fail) {
  let buffer = "";
  stream.setEncoding("utf8");
  stream.on("data", chunk => {
    buffer += chunk;
    if (Buffer.byteLength(buffer) > 4 * 1024 * 1024) {
      buffer = "";
      fail(Error("Codex 宿主响应超过缓冲上限"));
      return;
    }
    let end;
    while ((end = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0,end);
      buffer = buffer.slice(end + 1);
      let frame;
      try { frame = JSON.parse(line); } catch {
        fail(Error("Codex 宿主协议无效"));
        return;
      }
      try { receive(frame); } catch (error) {
        fail(error);
        return;
      }
    }
  });
}

function launchPackaged(runtime, cwd, env) {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.exitCode = null;
  child.signalCode = null;
  child.killed = false;
  const pipe = "\\\\.\\pipe\\eggist-appserver-" + randomUUID();
  const nonce = randomUUID();
  const server = net.createServer();
  let socket, launcher, helperPID, ready = false, closed = false;
  let queued = "", startup;

  function finish(code, error) {
    if (closed) return;
    closed = true;
    clearTimeout(startup);
    child.exitCode = code;
    if (socket && !socket.destroyed) {
      socket.end(JSON.stringify({kind:"close"}) + "\n");
    }
    server.close();
    if (launcher?.exitCode === null) launcher.kill();
    if (socket && !socket.destroyed) {
      const drain = setTimeout(() => socket.destroy(), 2000);
      drain.unref();
      socket.once("close", () => clearTimeout(drain));
    }
    child.stdout.end();
    child.stderr.end();
    if (error) child.emit("error", error);
    child.emit("close", code, null);
  }

  child.stdin = new Writable({
    write(bytes, encoding, callback) {
      const text = bytes.toString("utf8");
      if (closed) return callback(Error("Codex 宿主连接已结束"));
      if (ready) socket.write(JSON.stringify({kind:"stdin",text}) + "\n", callback);
      else {
        queued += text;
        if (Buffer.byteLength(queued) > 1024 * 1024) return callback(Error("Codex 启动等待缓冲已满"));
        callback();
      }
    },
    final(callback) {
      if (ready && !closed) socket.write(JSON.stringify({kind:"end"}) + "\n");
      callback();
    }
  });
  child.stdin.on("error", error => finish(1, error));
  child.kill = () => {
    if (closed) return false;
    child.killed = true;
    finish(0);
    return true;
  };
  const quote = value => "'" + value.replace(/'/g, "''") + "'";
  startup = setTimeout(() => finish(1, Error("Windows Codex 宿主启动超时")), 18000);
  startup.unref();
  server.on("error", error => finish(1, error));
  server.on("connection", connection => {
    if (socket || closed) { connection.destroy(); return; }
    socket = connection;
    readFrames(connection, frame => {
      if (!helperPID) {
        if (frame.kind !== "hello" || frame.nonce !== nonce || !Number.isInteger(frame.pid)) {
          return finish(1, Error("Codex 宿主连接未通过校验"));
        }
        helperPID = frame.pid;
        socket.write(JSON.stringify({kind:"start",runtime,cwd,env}) + "\n");
      } else if (frame.kind === "started") {
        ready = true;
        clearTimeout(startup);
        if (queued) socket.write(JSON.stringify({kind:"stdin",text:queued}) + "\n");
        queued = "";
        if (child.stdin.writableEnded) socket.write(JSON.stringify({kind:"end"}) + "\n");
      } else if (frame.kind === "stdout") {
        if (typeof frame.text !== "string") return finish(1, Error("Codex 宿主输出无效"));
        if (!child.stdout.write(frame.text)) {
          connection.pause();
          child.stdout.once("drain", () => connection.resume());
        }
      } else if (frame.kind === "stderr") {
        if (typeof frame.text !== "string") return finish(1, Error("Codex 宿主输出无效"));
        child.stderr.write(frame.text);
      } else if (frame.kind === "exit") finish(frame.code ?? 1);
      else if (frame.kind === "error") finish(1, Error(frame.message || "Codex 宿主启动失败"));
    }, error => finish(1,error));
    connection.on("error", error => finish(1, error));
    connection.on("close", () => { if (!closed) finish(1, Error("Codex 宿主连接已结束")); });
  });
  server.listen(pipe, () => {
    const inner = "& " + quote(process.execPath) + " " + quote(__filename) + " --helper " + quote(pipe) + " " + quote(nonce);
    const args = "-NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -Command " + inner;
    const command = "Invoke-CommandInDesktopPackage -PackageFamilyName OpenAI.Codex_2p2nqsd0c76g0 " +
      "-AppId App -Command powershell.exe -Args " + quote(args) + " -PreventBreakaway";
    launcher = spawn("powershell.exe", ["-NoLogo","-NoProfile","-NonInteractive","-Command",command], {
      windowsHide:true,stdio:["ignore","ignore","pipe"]
    });
    launcher.stderr.resume();
    launcher.on("error", error => finish(1, error));
    launcher.on("close", code => {
      if (code && !ready) finish(code, Error("Windows 未能启动 Codex 包宿主，请检查官方桌面安装"));
    });
  });
  return child;
}

function helper(pipe, nonce) {
  let child, stopped = false;
  const socket = net.connect(pipe);
  const startup = setTimeout(() => close(), 20000);
  const send = frame => !socket.destroyed && socket.write(JSON.stringify(frame) + "\n");
  function close() {
    if (stopped) return;
    stopped = true;
    clearTimeout(startup);
    if (child?.exitCode === null && !child.killed) child.kill();
    socket.destroy();
    setTimeout(() => process.exit(), 500).unref();
  }
  socket.on("connect", () => send({kind:"hello",pid:process.pid,nonce}));
  socket.on("error", close);
  socket.on("close", close);
  readFrames(socket, frame => {
    if (frame.kind === "start" && !child) {
      if (typeof frame.runtime !== "string" || !fs.existsSync(frame.runtime)) return close();
      const spec = require("./runtime.cjs").command(frame.runtime, ["app-server","--listen","stdio://"]);
      child = spawn(spec.file, spec.args, {
        cwd:frame.cwd,env:frame.env,windowsHide:true,stdio:["pipe","pipe","pipe"],
        windowsVerbatimArguments:spec.windowsVerbatimArguments
      });
      clearTimeout(startup);
      child.stdin.on("error", close);
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      for (const [stream,kind] of [[child.stdout,"stdout"],[child.stderr,"stderr"]]) {
        stream.on("data", text => {
          if (!send({kind,text})) {
            stream.pause();
            socket.once("drain", () => stream.resume());
          }
        });
      }
      child.on("error", error => send({kind:"error",message:error.message}));
      child.on("close", code => {send({kind:"exit",code});socket.end();});
      send({kind:"started"});
    } else if (frame.kind === "stdin" && child && typeof frame.text === "string") {
      child.stdin.write(frame.text);
    } else if (frame.kind === "end" && child) child.stdin.end();
    else if (frame.kind === "close") close();
  }, close);
}

if (require.main === module && process.argv[2] === "--helper") helper(process.argv[3],process.argv[4]);
module.exports = {launchPackaged,readFrames};
