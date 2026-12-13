(function () {
  "use strict";

  const escape = value => String(value == null ? "" : value).replace(/[&<>"']/g,
    character => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[character]);
  const icon = name => '<svg aria-hidden="true"><use href="#' + name + '"></use></svg>';

  function inline(value, depth = 0) {
    const text = String(value || "");
    if (depth > 5) return escape(text);
    const tokens = /(`+[^`\n]+`+|\[[^\]\n]+\]\([^\s)]+\)|\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|\*[^*\n]+\*|_[^_\n]+_)/g;
    let html = "", cursor = 0, match;
    while ((match = tokens.exec(text))) {
      html += escape(text.slice(cursor, match.index));
      const token = match[0];
      if (token.startsWith("`")) html += "<code>" + escape(token.replace(/^`+|`+$/g, "")) + "</code>";
      else if (token.startsWith("[")) {
        const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
        const safe = /^(https?:\/\/|mailto:|#)/i.test(link[2]);
        html += safe ? '<a href="' + escape(link[2]) + '" target="_blank" rel="noopener noreferrer">' + inline(link[1], depth + 1) + "</a>" : escape(token);
      } else if (token.startsWith("**") || token.startsWith("__")) html += "<strong>" + inline(token.slice(2,-2), depth + 1) + "</strong>";
      else if (token.startsWith("~~")) html += "<del>" + inline(token.slice(2,-2), depth + 1) + "</del>";
      else html += "<em>" + inline(token.slice(1,-1), depth + 1) + "</em>";
      cursor = match.index + token.length;
    }
    return html + escape(text.slice(cursor));
  }

  const listItem = line => /^(\s*)([-+*]|\d+[.)])\s+(.*)$/.exec(line);
  const cells = line => line.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map(cell => cell.trim().replace(/\\\|/g, "|"));
  const tableRule = line => /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
  const blockStart = line => /^\s*(#{1,6}\s|>\s?|`{3,}|~{3,}|([-*_])\2{2,}\s*$)/.test(line) || !!listItem(line);

  function markdown(value) {
    if(typeof mdToHtml==="function")return mdToHtml(value);
    const lines = String(value || "").replace(/\r\n?/g, "\n").split("\n");
    let html = "", index = 0;
    while (index < lines.length) {
      const line = lines[index];
      if (!line.trim()) { index++; continue; }
      const fence = /^\s{0,3}(`{3,}|~{3,})([^\s]*)/.exec(line);
      if (fence) {
        const code = [], marker = fence[1];
        index++;
        while (index < lines.length) {
          const close = /^\s{0,3}(`{3,}|~{3,})\s*$/.exec(lines[index]);
          if (close && close[1][0] === marker[0] && close[1].length >= marker.length) { index++; break; }
          code.push(lines[index++]);
        }
        html += '<div class="cx-code"><div class="cx-code-bar"><span>' + escape(fence[2] || "代码") +
          '</span><button type="button" class="cx-text-button" data-codex-action="copy-code" aria-label="复制代码">' + icon("i-copy") +
          '<span>复制</span></button></div><pre><code>' + escape(code.join("\n")) + "</code></pre></div>";
        continue;
      }
      const heading = /^\s{0,3}(#{1,6})\s+(.+)$/.exec(line);
      if (heading) {
        const level = Math.min(heading[1].length, 4);
        html += "<h" + level + ">" + inline(heading[2].replace(/\s+#+$/, "")) + "</h" + level + ">";
        index++; continue;
      }
      if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(line)) { html += "<hr>"; index++; continue; }
      if (/^\s*>/.test(line)) {
        const quoted = [];
        while (index < lines.length && /^\s*>/.test(lines[index])) quoted.push(lines[index++].replace(/^\s*> ?/, ""));
        html += "<blockquote>" + markdown(quoted.join("\n")) + "</blockquote>";
        continue;
      }
      if (index + 1 < lines.length && line.includes("|") && tableRule(lines[index + 1])) {
        const headers = cells(line);
        index += 2;
        html += '<div class="cx-table"><table><thead><tr>' + headers.map(cell=>"<th>" + inline(cell) + "</th>").join("") + "</tr></thead><tbody>";
        while (index < lines.length && lines[index].includes("|") && lines[index].trim()) {
          const row = cells(lines[index++]);
          html += "<tr>" + headers.map((_,column)=>"<td>" + inline(row[column] || "") + "</td>").join("") + "</tr>";
        }
        html += "</tbody></table></div>";
        continue;
      }
      const firstItem = listItem(line);
      if (firstItem) {
        const base = firstItem[1].length;
        const ordered = /^\d/.test(firstItem[2]);
        const tag = ordered ? "ol" : "ul";
        const start = ordered && parseInt(firstItem[2],10) !== 1 ? ' start="' + parseInt(firstItem[2],10) + '"' : "";
        html += "<" + tag + start + ">";
        while (index < lines.length) {
          const item = listItem(lines[index]);
          if (!item || item[1].length !== base || /^\d/.test(item[2]) !== ordered) break;
          index++;
          const content = [item[3]];
          const indent = item[1].length + item[2].length + 1;
          while (index < lines.length && lines[index].trim() && /^\s/.test(lines[index]) &&
            (!listItem(lines[index]) || listItem(lines[index])[1].length > base)) {
            content.push(lines[index++].slice(Math.min(indent, lines[index - 1].search(/\S/))));
          }
          html += "<li>" + markdown(content.join("\n")) + "</li>";
        }
        html += "</" + tag + ">";
        continue;
      }
      const paragraph = [line];
      index++;
      while (index < lines.length && lines[index].trim() && !blockStart(lines[index]) &&
        !(index + 1 < lines.length && tableRule(lines[index + 1]))) paragraph.push(lines[index++]);
      html += "<p>" + paragraph.map(text=>inline(text)).join("<br>") + "</p>";
    }
    return html;
  }

  function errorText(value) {
    let text = typeof value === "string" ? value : value?.message || JSON.stringify(value || "");
    try { const parsed = JSON.parse(text); text = parsed.error?.message || parsed.message || text; } catch {}
    return text;
  }

  function part(part) {
    if(typeof ContentUI!=="undefined"&&["image","activity","plan","search","mcp","tool","resource"].includes(part.kind))return ContentUI.part(part,typeof mdToHtml==="function"?mdToHtml:markdown);
    const id = escape(part.id || "");
    if (part.kind === "message") return '<div class="cx-prose" data-codex-reply="' + id + '">' + markdown(part.text) + "</div>";
    if (part.kind === "reasoning") return '<details class="cx-process" data-part-key="' + id + '"><summary>' + icon("i-sparkles") +
      '<span>思考摘要</span></summary><div class="cx-prose">' + markdown(part.text) + "</div></details>";
    if (part.kind === "command") {
      const failed = part.status === "failed" || (Number.isInteger(part.exitCode) && part.exitCode !== 0);
      const status = failed ? "执行失败" : part.status === "declined" ? "已拒绝" :
        part.status === "interrupted" ? "已停止" : ["completed","complete"].includes(part.status) ? "已完成" : part.done ? "已结束" : "运行中";
      return '<details class="cx-process' + (failed ? " is-failed" : "") + '" data-part-key="' + id + '"' + (failed ? " open" : "") +
        '><summary><span class="cx-command-sign">$</span><code>' + escape(part.command) + '</code><span class="cx-process-status">' +
        status + '</span></summary>' + (part.output ? '<pre class="cx-output">' + escape(part.output) + "</pre>" : "") +
        (Number.isInteger(part.exitCode) ? '<div class="cx-process-foot">退出码 ' + part.exitCode + "</div>" : "") + "</details>";
    }
    if (part.kind === "file") {
      const status = part.status === "failed" ? "修改失败" : part.status === "declined" ? "已拒绝修改" :
        part.status === "interrupted" ? "修改已中断" : part.done === false ? "正在修改" : "文件变更";
      return '<details class="cx-process' + (part.status === "failed" ? " is-failed" : "") + '" data-part-key="' + id + '"><summary>' + icon("i-file") + "<span>" + status +
        "</span></summary>" + (part.changes || []).map(change => '<div class="cx-file"><code>' + escape(change.path || change.file) +
          "</code>" + (change.diff ? '<pre class="cx-output">' + escape(change.diff) + "</pre>" : "") + "</div>").join("") + "</details>";
    }
    if (part.kind === "todo") return '<div class="cx-plan">' + (part.items || []).map(item=>'<div>' +
      '<span aria-hidden="true">' + (item.completed || item.status === "completed" ? "✓" : "○") + "</span>" +
      escape(item.text || item.step) + "</div>").join("") + "</div>";
    if (part.kind === "search") return '<div class="cx-search-note">' + icon("i-globe") + escape(part.query || part.text) + "</div>";
    if (part.kind === "mcp") return '<details class="cx-process" data-part-key="' + id + '"><summary>' + icon("i-layers") +
      "<span>" + escape([part.server,part.tool].filter(Boolean).join(" · ") || "工具调用") + '</span></summary><pre class="cx-output">' +
      escape(typeof part.result === "string" ? part.result : JSON.stringify(part.result ?? part.args ?? {},null,2)) + "</pre></details>";
    if (part.kind === "error") return '<div class="cx-error" role="status">' + escape(errorText(part.text)) + "</div>";
    return part.text ? '<div class="cx-prose">' + markdown(part.text) + "</div>" : "";
  }

  function message(message) {
    const id = escape(message.id || "");
    if (message.role === "user") return '<article class="cx-message cx-user codex-turn user" data-message-id="' + id +
      '"><div class="cx-user-text">' + escape(message.text) + (typeof ContentUI!=="undefined"?ContentUI.attachments(message.attachments):"") + "</div></article>";
    const parts = (message.parts || []).map(part).join("");
    return '<article class="cx-message cx-assistant codex-turn assistant" data-message-id="' + id + '">' +
      (parts || (message.pending ? '<div class="cx-waiting"><span class="cx-pulse"></span>正在处理…</div>' : "")) +
      (message.error ? '<div class="cx-error" role="status">' + escape(errorText(message.error)) + "</div>" : "") +
      (message.phase ? '<div class="cx-message-phase">' + escape(message.phase) + "</div>" : "") +
      (!message.pending && parts ? '<div class="cx-message-actions"><button type="button" class="cx-icon-button" data-copy-message="' + id +
        '" aria-label="复制回复">' + icon("i-copy") + "</button></div>" : "") + "</article>";
  }

  window.CodexRenderer = {escape, markdown, part, message, errorText};
})();
