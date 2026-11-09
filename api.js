/* =========================================================
   api.js · 服务调用层
   策略：
     - 优先调用本地代理 http://localhost:3001（key 仅存服务端）
     - 代理不可达时自动回退到本地 mock，保证可演示
   接口签名保持不变，方便未来替换为真实后端
   ========================================================= */
const Api = (() => {
  /* 同源（从代理服务器打开）时用相对路径；直接打开 index.html 时回退到本地代理 */
  const PROXY_URL = (typeof window !== "undefined" && window.location.protocol === "file:")
    ? "http://localhost:3001"
    : "";
  let proxyOk = null;       // null=未检测  true=可用  false=不可用
  let healthChecked = false;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  /* ---------- Agent 系统提示词 ---------- */
  const AGENT_PROMPTS = {
    explorer: "你是 Eggist 里的「项目开罐器」。用户在做项目前期调研。请把模糊的想法拆成可执行的研究步骤，输出用 Markdown，结构清晰，语气简洁，多用「###」和列表。结尾给一个可操作的下一步。",
    researcher: "你是 Eggist 里的「调研员」。擅长检索、归纳和提炼，要有证据意识，明确区分事实与推断。输出用 Markdown，给出可验证的假设。",
    critic: "你是 Eggist 里的「批判者」。专门挑战已有结论，指出逻辑漏洞、反例和未验证的假设，不做和事佬。语气直接但不抬杠。输出用 Markdown。",
    analyst: "你是 Eggist 里的「商业分析师」。关注市场规模、竞品差异、盈利模式和风险。给出可执行的商业判断，输出用 Markdown。",
    writer: "你是 Eggist 里的「写作者」。把零散素材组织成结构清晰、可读性强的文档。输出用 Markdown。"
  };

  /* ---------- 代理健康检测 ---------- */
  async function checkProxy(force) {
    if (healthChecked && !force) return proxyOk;
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 1400);
      const r = await fetch(PROXY_URL + "/health", { signal: ctrl.signal });
      clearTimeout(t);
      const j = await r.json();
      proxyOk = !!j.ok;
    } catch (e) {
      proxyOk = false;
    }
    healthChecked = true;
    return proxyOk;
  }
  function setProxyStatus(ok) { healthChecked = true; proxyOk = ok; }

  /* ---------- 从文本中提取工作步骤 / 引用 / 表情包 ---------- */
  function deriveSteps(text, agentName) {
    const steps = [];
    const lines = (text || "").split(/\r?\n/);
    let collected = 0;
    for (const line of lines) {
      if (collected >= 3) break;
      const m = line.match(/^\s*(?:[-*•]|\d+[.、)])\s+(.{2,80})/);
      if (m) {
        steps.push({ icon: "i-check", label: m[1].slice(0, 30), detail: agentName || "AI", done: true });
        collected++;
      }
    }
    if (!steps.length) {
      steps.push({ icon: "i-compass", label: "理解问题与上下文", detail: "读取当前节点", done: true });
      steps.push({ icon: "i-sparkles", label: "生成结构化回答", detail: agentName || "AI", done: true });
    }
    return steps;
  }

  function deriveSources(text) {
    /* 真实联网检索留待后续接入搜索服务；这里根据关键词映射到演示来源 */
    const pool = ["w1", "w2", "w3", "w4", "w5", "w6"];
    const out = [];
    const hit = (kw) => new RegExp(kw, "i").test(text || "");
    if (hit("竞品|对比|市场|商业")) out.push("w3", "w6");
    if (hit("调研|文献|资料|制度|宗族")) out.push("w1", "w2", "w4");
    if (hit("idea|想法|发散|创意|方向")) out.push("w3");
    if (hit("报告|成果|ppt|文档")) out.push("w5");
    if (!out.length) out.push("w2", "w6");
    return Array.from(new Set(out)).slice(0, 3);
  }

  function pickSticker(text) {
    if (!text) return "🐣";
    if (/(对比|竞品|差异|批判|风险)/i.test(text)) return "🤔";
    if (/(调研|文献|证据|假设)/i.test(text)) return "🔍";
    if (/(发散|idea|创意|灵感)/i.test(text)) return "✨";
    if (/(报告|成果|文档|ppt)/i.test(text)) return "🫡";
    if (/(步骤|下一步|执行)/i.test(text)) return "🧭";
    const pool = ["🐣", "🪺", "🥚", "🐤", "🌱"];
    return pool[Math.floor(Math.random() * pool.length)];
  }

  function countTokens(text) {
    if (!text) return 0;
    /* 粗估：中文约 1.5 字/token，英文约 4 字符/token */
    const cn = (text.match(/[\u4e00-\u9fa5]/g) || []).length;
    const other = text.length - cn;
    return Math.round(cn / 1.5 + other / 4);
  }

  /* ---------- 真实：流式对话 ---------- */
  async function realChat({ prompt, model, agent, contextCard, onDelta }) {
    const modelId = (model && model.id) || "deepseek-chat";
    const agentId = (agent && agent.id) || "explorer";
    const sys = AGENT_PROMPTS[agentId] || AGENT_PROMPTS.explorer;

    const userMsg = (contextCard && contextCard.title)
      ? `【当前节点：${contextCard.title}】\n${prompt}`
      : prompt;

    const resp = await fetch(PROXY_URL + "/chat/stream", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: modelId,
        messages: [
          { role: "system", content: sys },
          { role: "user", content: userMsg }
        ],
        temperature: 0.6,
        max_tokens: 4096
      })
    });

    if (!resp.ok || !resp.body) {
      const txt = await resp.text().catch(() => "");
      throw new Error("代理 " + resp.status + (txt ? "：" + txt.slice(0, 120) : ""));
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";
    let full = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (!payload) continue;
        try {
          const obj = JSON.parse(payload);
          if (obj.delta) {
            full += obj.delta;
            if (onDelta) onDelta(full);
          }
        } catch (e) { /* 忽略不完整片段 */ }
      }
    }

    const finalText = full.trim();
    return {
      text: finalText,
      steps: deriveSteps(finalText, agent && agent.name),
      sources: deriveSources(finalText),
      sticker: pickSticker(finalText),
      model: modelId,
      agent: agentId,
      tokens: countTokens(prompt) + countTokens(finalText)
    };
  }

  /* ---------- 真实：原始流式（自定义 messages，返回累积全文） ---------- */
  async function realStream(messages, onDelta, opts) {
    const resp = await fetch(PROXY_URL + "/chat/stream", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: (opts && opts.model) || "deepseek-chat",
        messages,
        temperature: (opts && typeof opts.temperature === "number") ? opts.temperature : 0.6,
        max_tokens: (opts && opts.max_tokens) || 4096
      })
    });
    if (!resp.ok || !resp.body) {
      const txt = await resp.text().catch(() => "");
      throw new Error("代理 " + resp.status + (txt ? "：" + txt.slice(0, 120) : ""));
    }
    const reader = resp.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "", full = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (!payload) continue;
        try {
          const obj = JSON.parse(payload);
          if (obj.delta) { full += obj.delta; if (onDelta) onDelta(full); }
        } catch (e) { /* 忽略不完整片段 */ }
      }
    }
    return full.trim();
  }

  /* 从 Markdown 全文里推导标题与摘要 */
  function deriveResultMeta(md, fallbackTitle) {
    let title = fallbackTitle;
    const lines = String(md || "").split(/\r?\n/);
    for (const line of lines) {
      const m = line.match(/^#\s+(.+)/);
      if (m) { title = m[1].trim(); break; }
    }
    let afterTitle = false, para = [];
    for (const line of lines) {
      const t = line.trim();
      if (t.match(/^#\s+/)) { afterTitle = true; continue; }
      if (!afterTitle) continue;
      if (!t) { if (para.length) break; continue; }
      if (t.match(/^##\s+/)) break;
      para.push(t);
    }
    const summary = para.join(" ").slice(0, 80) || stripMd(md).slice(0, 80);
    return { title, summary };
  }

  /* ---------- 真实：结构化 JSON ---------- */
  async function realJson(messages, schemaHint) {
    const resp = await fetch(PROXY_URL + "/chat/json", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "deepseek-chat",
        messages,
        temperature: 0.4,
        max_tokens: 4096
      })
    });
    if (!resp.ok) throw new Error("代理 " + resp.status);
    const j = await resp.json();
    let obj;
    try { obj = JSON.parse(j.text); }
    catch (e) {
      /* 尝试提取第一个 JSON 对象 */
      const m = j.text.match(/\{[\s\S]*\}/);
      if (m) obj = JSON.parse(m[0]); else throw e;
    }
    return obj;
  }

  /* =========================================================
     Mock 回退（保留演示能力，代理不可用时使用）
     ========================================================= */
  function mockReply(prompt, modelName, agentName) {
    const p = prompt || "";
    const prefix = modelName ? `（${modelName}）` : "";
    if (/竞品|对比|比较|vs|差异/i.test(p)) {
      return {
        text: `先给一个可对照的框架，再落到结论。\n\n### 对照维度\n- **入口差异**：他们从「生成」进入，我们想从「发现问题」进入。\n- **组织方式**：对话列表 vs 对话树 + 白板。\n- **成果路径**：事后整理 vs 框选卡片即时生成。\n\n### 初步结论\n如果目标是项目前期，**对话树 + 白板**的组合比纯聊天窗口更贴合「发散—验证—找回」的循环。`,
        steps: [
          { icon: "i-globe", label: "联网检索竞品资料", detail: "命中 6 个来源", done: true },
          { icon: "i-layers", label: "抽取 3 个对照维度", detail: "入口 / 组织 / 成果", done: true },
          { icon: "i-check", label: "生成初步结论", detail: agentName || "调研员", done: true }
        ],
        sources: ["w3", "w6"],
        sticker: "🤔"
      };
    }
    return {
      text: `我把这个问题放回当前节点看：${p ? `「${p.slice(0, 42)}${p.length > 42 ? "…" : ""}」` : "你刚才的思路"}。\n\n可以先做三件事：\n- 把它拆成一个**可以被证伪的假设**；\n- 找出 2 个能验证它的最小动作；\n- 把结论挂回白板，方便之后找回。`,
      steps: [
        { icon: "i-compass", label: "理解上下文", detail: "读取 1 张卡片", done: true },
        { icon: "i-sparkles", label: "生成下一步", detail: agentName || "项目开罐器", done: true }
      ],
      sources: ["w2", "w6"],
      sticker: "🐣"
    };
  }

  return {
    PROXY_URL,
    checkProxy,
    setProxyStatus,

    async askAI({ prompt, model, agent, contextCard, onDelta }) {
      const ok = await checkProxy();
      if (ok) {
        try {
          return await realChat({ prompt, model, agent, contextCard, onDelta });
        } catch (e) {
          console.warn("[Eggist] 真实调用失败，回退 mock：", e.message);
          setProxyStatus(false);
        }
      }
      await wait(700 + Math.random() * 400);
      const reply = mockReply(prompt, model ? model.short : "DeepSeek", agent ? agent.name : "");
      return {
        ...reply,
        model: model ? model.id : "deepseek-chat",
        agent: agent ? agent.id : "explorer",
        tokens: 420 + Math.floor(Math.random() * 300)
      };
    },

    /* 真实生成成果（结构化 JSON → Markdown） */
    async generateResult({ cards, type, title }) {
      const ok = await checkProxy();
      const names = cards.map((c) => c.title).filter(Boolean);
      const finalTitle = (title && title.trim()) || `${type} · ${names[0] || "未命名调研"}`;

      if (ok) {
        try {
          const obj = await realJson([
            { role: "system", content: "你是 Eggist 的成果生成器。根据输入的卡片内容，输出一份" + type + "。必须返回 JSON，字段为 title(string)、summary(string, 80字内)、body(string, Markdown 正文，含 ## 小节，不少于 600 字)。" },
            { role: "user", content: "卡片列表：\n" + cards.map((c, i) => `${i + 1}. ${c.title}${c.desc ? " — " + c.desc : ""}${(c.messages || []).slice(-2).map(m => "\n  " + (m.role === "user" ? "问" : "答") + ": " + (m.text || "").slice(0, 120)).join("")}`).join("\n") + "\n\n请生成「" + type + "」。" }
          ]);
          const body = obj.body || "";
          const result = {
            id: "r_" + Date.now().toString(36),
            type,
            title: obj.title || finalTitle,
            summary: obj.summary || "",
            words: countTokens(body) * 2,
            updated: "刚刚",
            starred: false,
            cover: {
              "调研文档": "landscape", "竞品报告": "abstract", "痛点观察": "portrait",
              "IDEA": "grid", "PPT": "dark"
            }[type] || "landscape",
            body,
            sourceCard: null
          };
          return { code: 0, data: result, tokens: countTokens(body) * 2 };
        } catch (e) {
          console.warn("[Eggist] 成果生成失败，回退 mock：", e.message);
          setProxyStatus(false);
        }
      }
      /* mock 回退 */
      await wait(1200);
      const lead = "由 " + names.length + " 张卡片生成的" + type + "。";
      const body = `# ${finalTitle}\n\n## 一、结论先行\n${lead}\n\n## 二、输入材料\n${names.map((n, i) => `${i + 1}. ${n}`).join("\n")}\n\n## 三、核心发现\n- 形成一条相对清晰的主线：先拆问题，再做验证。\n- 仍有未验证的假设，需最小成本测试。\n\n## 四、下一步\n1. 为未验证假设设计最小验证动作。\n2. 补齐一手资料。`;
      return {
        code: 0,
        data: {
          id: "r_" + Date.now().toString(36), type, title: finalTitle,
          summary: lead, words: countTokens(body) * 2, updated: "刚刚",
          starred: false, cover: "landscape", body, sourceCard: null
        },
        tokens: 1800
      };
    },

    /* 流式生成成果：边生成边回调 Markdown 全文，最后返回 result 对象 */
    async generateResultStream({ cards, type, title, onDelta }) {
      const ok = await checkProxy();
      const names = cards.map((c) => c.title).filter(Boolean);
      const finalTitle = (title && title.trim()) || `${type} · ${names[0] || "未命名调研"}`;
      const coverMap = { "调研文档": "landscape", "竞品报告": "abstract", "痛点观察": "portrait", "IDEA": "grid", "PPT": "dark" };

      if (ok) {
        try {
          const sys = "你是 Eggist 的成果生成器。根据输入的卡片内容，输出一份" + type + "。直接输出 Markdown 正文，第一行必须是 `# 标题`，随后是正文，包含 ## 小节，不少于 600 字。不要输出 JSON，不要多余说明。";
          const usr = "卡片列表：\n" + cards.map((c, i) => `${i + 1}. ${c.title}${c.desc ? " — " + c.desc : ""}${(c.messages || []).slice(-2).map(m => "\n  " + (m.role === "user" ? "问" : "答") + ": " + (m.text || "").slice(0, 120)).join("")}`).join("\n") + "\n\n请生成「" + type + "」。建议标题：" + finalTitle;
          const full = await realStream(
            [{ role: "system", content: sys }, { role: "user", content: usr }],
            onDelta,
            { temperature: 0.5, max_tokens: 4096 }
          );
          const meta = deriveResultMeta(full, finalTitle);
          const result = {
            id: "r_" + Date.now().toString(36), type,
            title: meta.title, summary: meta.summary,
            words: countTokens(full) * 2, updated: "刚刚", starred: false,
            cover: coverMap[type] || "landscape", body: full, sourceCard: null
          };
          return { code: 0, data: result, tokens: countTokens(full) * 2 };
        } catch (e) {
          console.warn("[Eggist] 流式成果生成失败，回退 mock：", e.message);
          setProxyStatus(false);
        }
      }
      /* mock 回退：模拟流式逐字输出 */
      const lead = "由 " + names.length + " 张卡片生成的" + type + "。";
      const body = `# ${finalTitle}\n\n## 一、结论先行\n${lead}\n\n## 二、输入材料\n${names.map((n, i) => `${i + 1}. ${n}`).join("\n")}\n\n## 三、核心发现\n- 形成一条相对清晰的主线：先拆问题，再做验证。\n- 仍有未验证的假设，需最小成本测试。\n\n## 四、下一步\n1. 为未验证假设设计最小验证动作。\n2. 补齐一手资料。`;
      if (onDelta) {
        for (let i = 0; i <= body.length; i += 24) {
          onDelta(body.slice(0, i));
          await wait(28);
        }
        onDelta(body);
      }
      return {
        code: 0,
        data: {
          id: "r_" + Date.now().toString(36), type, title: finalTitle,
          summary: lead, words: countTokens(body) * 2, updated: "刚刚",
          starred: false, cover: coverMap[type] || "landscape", body, sourceCard: null
        },
        tokens: 1800
      };
    },

    /* 对比分析（结构化） */
    async compareCards({ cards }) {
      const ok = await checkProxy();
      if (ok) {
        try {
          const obj = await realJson([
            { role: "system", content: "你是「批判者」。对以下卡片做交叉验证，找出结论冲突与空白。返回 JSON：{ conclusion: string, conflicts: string[], gaps: string[], next: string }。" },
            { role: "user", content: cards.map((c, i) => `${i + 1}. ${c.title}${c.desc ? "：" + c.desc : ""}`).join("\n") }
          ]);
          const text = `### 结论\n${obj.conclusion || ""}\n\n### 潜在冲突\n${(obj.conflicts || []).map(x => `- ${x}`).join("\n") || "- 暂未发现明显冲突"}\n\n### 证据空白\n${(obj.gaps || []).map(x => `- ${x}`).join("\n") || "- 证据相对充分"}\n\n### 下一步\n${obj.next || ""}`;
          return {
            text,
            steps: [{ icon: "i-layers", label: "交叉验证 " + cards.length + " 张卡片", detail: "批判者视角", done: true }],
            sources: ["w3", "w6"],
            sticker: "🤔",
            model: "deepseek-chat",
            agent: "critic",
            tokens: countTokens(text)
          };
        } catch (e) {
          console.warn("[Eggist] 对比失败，回退 mock：", e.message);
          setProxyStatus(false);
        }
      }
      await wait(900);
      return {
        text: `### 结论\n这 ${cards.length} 张卡片的主线基本一致，但有两处需要验证。\n\n### 潜在冲突\n- 对「用户是谁」的定义不够统一。\n- 对「先发散还是先收敛」的顺序有分歧。\n\n### 证据空白\n- 缺少一手用户访谈。\n- 缺少竞品的实际操作录屏。`,
        steps: [{ icon: "i-layers", label: "交叉验证", detail: "批判者视角", done: true }],
        sources: ["w3", "w6"],
        sticker: "🤔",
        model: "deepseek-chat",
        agent: "critic",
        tokens: 500
      };
    },

    async searchWeb(query) {
      const q = (query || "").trim();
      if (!q) return { code: 400, data: [], query: "", message: "请输入搜索关键词" };
      const ok = await checkProxy();
      if (!ok) return { code: 503, data: [], query: q, message: "本地代理未启动，无法进行真实搜索" };
      try {
        const resp = await fetch(PROXY_URL + "/search", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ query: q, num: 6 })
        });
        const j = await resp.json();
        if (j.code === 0) return { code: 0, data: j.data || [], query: j.query || q, total: j.total };
        return { code: j.code || resp.status, data: [], query: q, message: j.message || "搜索失败" };
      } catch (e) {
        return { code: 502, data: [], query: q, message: "搜索服务不可达：" + e.message };
      }
    },

    async loadProject(id) {
      await wait(200);
      const project = DB.projects.find((p) => p.id === id);
      return { code: 0, data: project || null };
    },

    async createProject(name) {
      await wait(200);
      return {
        code: 0,
        data: {
          id: "p_" + Date.now().toString(36),
          name: name || "未命名项目",
          desc: "从一句话开始，长出一张调研地图",
          icon: "i-folder",
          updated: "刚刚",
          board: { view: null, cards: [], links: [] },
          chats: [],
          results: []
        }
      };
    }
  };
})();
