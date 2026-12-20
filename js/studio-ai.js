/*
 * Black Titanium Studio AI — shared by the studio hub, Enforcement Mode and Quire.
 *
 * Three ways to answer, chosen in the Studio Settings box:
 *   rules  – built-in rules only. Nothing downloads and nothing leaves the device.
 *   local  – a small open model runs in this browser through Transformers.js
 *            (WebGPU when the device has it, WebAssembly otherwise). It downloads
 *            once from Hugging Face, is cached by the browser, then works offline.
 *   cloud  – the user's own Claude, OpenAI or Gemini key, called straight from
 *            the browser. The key is kept for this tab only unless the user ticks
 *            "Remember on this device".
 *
 * Every caller keeps its own rules-based answer, so the tools work with AI off.
 * Settings are shared by every page on this site through localStorage.
 */
(function () {
  'use strict';

  var SETTINGS_KEY = 'bts.studio.settings.v1';
  var KEY_PREFIX = 'bts.studio.key.';
  var TRANSFORMERS_URL = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.web.min.js';
  var MODEL_CACHE = 'transformers-cache';
  var CLOUD_TIMEOUT_MS = 120000;

  var LOCAL_MODELS = {
    small: { id: 'HuggingFaceTB/SmolLM2-360M-Instruct', label: 'Small — about 250 MB, fastest' },
    better: { id: 'onnx-community/Qwen2.5-0.5B-Instruct', label: 'Better — about 500 MB, writes better' }
  };

  var PROVIDERS = {
    anthropic: { label: 'Claude (Anthropic)', model: 'claude-opus-5-5', hint: 'Starts with sk-ant-' },
    openai: { label: 'OpenAI', model: 'gpt-4.1-mini', hint: 'Starts with sk-' },
    gemini: { label: 'Google Gemini', model: 'gemini-2.5-flash', hint: 'From Google AI Studio' }
  };

  var host = {
    app: 'studio',
    cloudAllowed: function () { return true; },
    cloudLockedText: '',
    onChange: null
  };

  /* ---------- settings ---------- */

  function defaults() {
    return { mode: 'rules', localModel: 'small', provider: 'anthropic', models: {}, remember: false };
  }

  function readSettings() {
    var s = defaults();
    try {
      var raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
      if (raw && typeof raw === 'object') {
        if (raw.mode === 'rules' || raw.mode === 'local' || raw.mode === 'cloud') s.mode = raw.mode;
        if (LOCAL_MODELS[raw.localModel]) s.localModel = raw.localModel;
        if (PROVIDERS[raw.provider]) s.provider = raw.provider;
        if (raw.models && typeof raw.models === 'object') {
          Object.keys(PROVIDERS).forEach(function (p) {
            if (typeof raw.models[p] === 'string' && raw.models[p].trim()) s.models[p] = raw.models[p].trim().slice(0, 80);
          });
        }
        s.remember = raw.remember === true;
      }
    } catch (err) { /* keep defaults */ }
    return s;
  }

  var settings = readSettings();

  function saveSettings() {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (err) { /* storage full or blocked */ }
    if (typeof host.onChange === 'function') host.onChange(status());
    renderBadges();
  }

  window.addEventListener('storage', function (event) {
    if (event.key === SETTINGS_KEY) { settings = readSettings(); renderBadges(); }
  });

  function modelFor(provider) {
    return settings.models[provider] || PROVIDERS[provider].model;
  }

  /* ---------- keys ---------- */

  function getKey(provider) {
    var k = '';
    try { k = sessionStorage.getItem(KEY_PREFIX + provider) || ''; } catch (err) { k = ''; }
    if (!k) { try { k = localStorage.getItem(KEY_PREFIX + provider) || ''; } catch (err) { k = ''; } }
    return k;
  }

  function setKey(provider, key, remember) {
    var clean = String(key || '').trim();
    try { sessionStorage.removeItem(KEY_PREFIX + provider); } catch (err) { /* ignore */ }
    try { localStorage.removeItem(KEY_PREFIX + provider); } catch (err) { /* ignore */ }
    if (!clean) return;
    try {
      if (remember) localStorage.setItem(KEY_PREFIX + provider, clean);
      else sessionStorage.setItem(KEY_PREFIX + provider, clean);
    } catch (err) { /* ignore */ }
  }

  function forgetKeys() {
    Object.keys(PROVIDERS).forEach(function (p) { setKey(p, '', false); });
  }

  /* ---------- status ---------- */

  var local = { pipe: null, loading: null, device: '', pct: 0, error: '', cached: null, listeners: [] };

  function status() {
    var cloudOk = host.cloudAllowed();
    if (settings.mode === 'cloud') {
      if (!cloudOk) return { mode: 'cloud', ready: false, label: 'Own-key AI is locked on this plan', tone: 'warn' };
      if (!getKey(settings.provider)) return { mode: 'cloud', ready: false, label: 'Add your ' + PROVIDERS[settings.provider].label + ' key', tone: 'warn' };
      return { mode: 'cloud', ready: true, label: PROVIDERS[settings.provider].label + ' ready', tone: 'ok' };
    }
    if (settings.mode === 'local') {
      if (local.pipe) return { mode: 'local', ready: true, label: 'On-device AI ready (' + (local.device === 'webgpu' ? 'graphics chip' : 'standard') + ')', tone: 'ok' };
      if (local.loading) return { mode: 'local', ready: false, label: 'Downloading on-device AI ' + Math.round(local.pct) + '%', tone: 'busy' };
      if (local.error) return { mode: 'local', ready: false, label: 'On-device AI could not start', tone: 'warn' };
      if (local.cached) return { mode: 'local', ready: false, label: 'On-device AI saved, starts on first use', tone: 'ok' };
      return { mode: 'local', ready: false, label: 'On-device AI not downloaded yet', tone: 'warn' };
    }
    return { mode: 'rules', ready: true, label: 'Built-in rules (AI off)', tone: 'muted' };
  }

  /* ---------- local AI (Transformers.js) ---------- */

  function emitLocal() {
    local.listeners.forEach(function (fn) { try { fn(status(), local.pct); } catch (err) { /* ignore */ } });
    renderBadges();
  }

  function checkCache() {
    if (!('caches' in window)) { local.cached = false; return Promise.resolve(false); }
    var id = LOCAL_MODELS[settings.localModel].id;
    return caches.open(MODEL_CACHE).then(function (cache) { return cache.keys(); }).then(function (keys) {
      local.cached = keys.some(function (req) { return req.url.indexOf(id) !== -1 && /\.onnx/.test(req.url); });
      emitLocal();
      return local.cached;
    }).catch(function () { local.cached = false; return false; });
  }

  function webgpuReady() {
    if (!navigator.gpu || typeof navigator.gpu.requestAdapter !== 'function') return Promise.resolve(false);
    return navigator.gpu.requestAdapter().then(function (a) { return !!a; }).catch(function () { return false; });
  }

  function loadLocal() {
    if (local.pipe) return Promise.resolve(local.pipe);
    if (local.loading) return local.loading;
    local.error = '';
    local.pct = 0;
    var model = LOCAL_MODELS[settings.localModel];
    var files = {};
    function onProgress(p) {
      if (!p) return;
      if (p.status === 'progress_total' && typeof p.progress === 'number') {
        local.pct = p.progress;
      } else if (p.status === 'progress' && p.file) {
        files[p.file] = { loaded: p.loaded || 0, total: p.total || 0 };
        var loaded = 0, total = 0;
        Object.keys(files).forEach(function (f) { loaded += files[f].loaded; total += files[f].total; });
        if (total > 0) local.pct = Math.min(99, (loaded / total) * 100);
      } else if (p.status === 'ready') {
        local.pct = 100;
      }
      emitLocal();
    }
    local.loading = import(TRANSFORMERS_URL).then(function (tf) {
      tf.env.allowLocalModels = false;
      function build(device) {
        return tf.pipeline('text-generation', model.id, {
          device: device,
          dtype: device === 'webgpu' ? 'q4f16' : 'q4',
          progress_callback: onProgress
        }).then(function (pipe) { local.device = device; return pipe; });
      }
      return webgpuReady().then(function (gpu) {
        if (!gpu) return build('wasm');
        return build('webgpu').catch(function () { files = {}; return build('wasm'); });
      });
    }).then(function (pipe) {
      local.pipe = pipe;
      local.loading = null;
      local.pct = 100;
      local.cached = true;
      emitLocal();
      return pipe;
    }, function (err) {
      local.loading = null;
      local.error = (err && err.message) ? err.message : 'The model could not load.';
      emitLocal();
      throw new Error('On-device AI could not start on this browser. ' + local.error);
    });
    emitLocal();
    return local.loading;
  }

  function removeLocal() {
    local.pipe = null;
    local.cached = false;
    local.pct = 0;
    var done = ('caches' in window) ? caches.delete(MODEL_CACHE) : Promise.resolve(true);
    return done.then(function () { emitLocal(); });
  }

  function runLocal(system, prompt, maxTokens) {
    return loadLocal().then(function (pipe) {
      var messages = [{ role: 'system', content: system }, { role: 'user', content: prompt }];
      return pipe(messages, { max_new_tokens: Math.min(maxTokens || 400, 600), do_sample: false, return_full_text: false });
    }).then(function (out) {
      var first = Array.isArray(out) ? out[0] : out;
      var gen = first && first.generated_text;
      if (Array.isArray(gen)) {
        var last = gen[gen.length - 1];
        return (last && last.content) ? String(last.content) : '';
      }
      return String(gen || '');
    });
  }

  /* ---------- cloud AI (own key) ---------- */

  function timedFetch(url, options) {
    var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, CLOUD_TIMEOUT_MS) : 0;
    if (ctrl) options.signal = ctrl.signal;
    return fetch(url, options).then(function (res) {
      clearTimeout(timer);
      return res.text().then(function (body) {
        var data = null;
        try { data = body ? JSON.parse(body) : null; } catch (err) { data = null; }
        if (!res.ok) {
          var msg = (data && data.error && (data.error.message || data.error)) || ('HTTP ' + res.status);
          if (res.status === 401 || res.status === 403) msg = 'The key was refused. Check it in Studio Settings. (' + msg + ')';
          if (res.status === 429) msg = 'The AI service says you are over your limit right now. Try again shortly.';
          throw new Error(String(msg));
        }
        return data;
      });
    }, function (err) {
      clearTimeout(timer);
      if (err && err.name === 'AbortError') throw new Error('The AI took too long to answer.');
      throw new Error('Could not reach the AI service. Check your connection.');
    });
  }

  function anthropicSupports(model, feature) {
    if (feature === 'effort') return /^claude-(opus-5|sonnet-5|fable|mythos|haiku-5)/.test(model);
    if (feature === 'fallbacks') return /^claude-(opus-5|sonnet-5-5|fable-5-[12])/.test(model);
    return false;
  }

  function runCloud(system, prompt, maxTokens) {
    var provider = settings.provider;
    var key = getKey(provider);
    var model = modelFor(provider);
    var max = maxTokens || 1200;
    if (provider === 'anthropic') {
      var headers = {
        'content-type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true'
      };
      var body = { model: model, max_tokens: Math.max(max, 1024), system: system, messages: [{ role: 'user', content: prompt }] };
      if (anthropicSupports(model, 'effort')) body.output_config = { effort: 'medium' };
      if (anthropicSupports(model, 'fallbacks')) {
        headers['anthropic-beta'] = 'server-side-fallback-2026-07-01';
        body.fallbacks = 'default';
      }
      return timedFetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: headers, body: JSON.stringify(body) })
        .then(function (data) {
          if (data && data.stop_reason === 'refusal') throw new Error('The AI declined this request.');
          var blocks = (data && Array.isArray(data.content)) ? data.content : [];
          return blocks.filter(function (b) { return b.type === 'text'; }).map(function (b) { return b.text; }).join('').trim();
        });
    }
    if (provider === 'openai') {
      return timedFetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
        body: JSON.stringify({ model: model, max_completion_tokens: max, messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }] })
      }).then(function (data) {
        var c = data && data.choices && data.choices[0] && data.choices[0].message;
        return c && c.content ? String(c.content).trim() : '';
      });
    }
    return timedFetch('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens: max }
      })
    }).then(function (data) {
      var cand = data && data.candidates && data.candidates[0];
      var parts = cand && cand.content && cand.content.parts;
      return Array.isArray(parts) ? parts.map(function (p) { return p.text || ''; }).join('').trim() : '';
    });
  }

  /* ---------- public ask ---------- */

  /**
   * Ask the active AI. Resolves to { text, via } or to null when AI is off,
   * locked or missing a key, so the caller can fall back to its built-in rules.
   * Rejects only when an AI was asked and failed.
   */
  function ask(opts) {
    var system = String(opts.system || 'You are a careful assistant.');
    var prompt = String(opts.prompt || '');
    var maxTokens = opts.maxTokens || 900;
    var st = status();
    if (st.mode === 'cloud') {
      if (!host.cloudAllowed() || !getKey(settings.provider)) return Promise.resolve(null);
      return runCloud(system, prompt, maxTokens).then(function (text) {
        return { text: text, via: PROVIDERS[settings.provider].label };
      });
    }
    if (st.mode === 'local') {
      return runLocal(system, prompt.slice(0, 6000), maxTokens).then(function (text) {
        return { text: text, via: 'on-device AI' };
      });
    }
    return Promise.resolve(null);
  }

  /** Pull the first JSON object or array out of an AI reply. Returns null if none parses. */
  function extractJSON(text) {
    if (!text) return null;
    var fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
    var src = fenced ? fenced[1] : text;
    var start = src.search(/[\[{]/);
    if (start === -1) return null;
    var open = src[start], close = open === '{' ? '}' : ']';
    var depth = 0, inStr = false, esc = false;
    for (var i = start; i < src.length; i += 1) {
      var ch = src[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === open) depth += 1;
      else if (ch === close) {
        depth -= 1;
        if (depth === 0) {
          try { return JSON.parse(src.slice(start, i + 1)); } catch (err) { return null; }
        }
      }
    }
    return null;
  }

  /* ---------- UI helpers ---------- */

  function h(tag, attrs, kids) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'text') node.textContent = attrs[k];
        else if (k === 'class') node.className = attrs[k];
        else if (k.slice(0, 2) === 'on' && typeof attrs[k] === 'function') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] === true) node.setAttribute(k, '');
        else if (attrs[k] !== false && attrs[k] != null) node.setAttribute(k, attrs[k]);
      });
    }
    (kids || []).forEach(function (kid) {
      if (kid == null) return;
      node.append(typeof kid === 'string' ? document.createTextNode(kid) : kid);
    });
    return node;
  }


  /* Styles live in studio-ai.css, linked by each page (strict CSP pages refuse inline styles). */
  function ensureCSS() {}

  /* ---------- badges ---------- */

  var badges = [];

  function renderBadges() {
    var st = status();
    badges.forEach(function (b) {
      b.dot.setAttribute('data-tone', st.tone);
      b.text.textContent = st.label;
    });
  }

  function badge() {
    ensureCSS();
    badges = badges.filter(function (b) { return b.node.isConnected; });
    var dot = h('span', { class: 'bts-ai-dot', 'aria-hidden': 'true' });
    var text = h('span');
    var node = h('button', { type: 'button', class: 'bts-ai-badge', title: 'Studio Settings: choose how the AI helpers work', onclick: openSettings }, [dot, text]);
    badges.push({ node: node, dot: dot, text: text });
    renderBadges();
    return node;
  }

  /* ---------- settings dialog ---------- */

  var dialog = null;

  function openSettings() {
    ensureCSS();
    if (dialog) dialog.remove();
    var draft = JSON.parse(JSON.stringify(settings));

    function modeBox(value, title, desc, sub) {
      var input = h('input', { type: 'radio', name: 'bts-ai-mode', value: value });
      input.checked = draft.mode === value;
      input.addEventListener('change', function () { draft.mode = value; refresh(); });
      return h('label', { class: 'bts-ai-mode' }, [input, h('strong', { text: title }), h('p', { text: desc }), sub]);
    }

    /* local section */
    var modelSel = h('select', { 'aria-label': 'On-device model' });
    Object.keys(LOCAL_MODELS).forEach(function (k) {
      var o = h('option', { value: k, text: LOCAL_MODELS[k].label });
      if (k === draft.localModel) o.selected = true;
      modelSel.append(o);
    });
    modelSel.addEventListener('change', function () { draft.localModel = modelSel.value; });
    var bar = h('span');
    var barWrap = h('div', { class: 'bts-ai-bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-label': 'On-device AI download' }, [bar]);
    var localLine = h('p', { 'aria-live': 'polite' });
    var dl = h('button', { type: 'button', class: 'bts-ai-btn bts-ai-btn-gold', text: 'Download now' });
    var rm = h('button', { type: 'button', class: 'bts-ai-btn', text: 'Remove download' });
    dl.addEventListener('click', function () {
      if (draft.localModel !== settings.localModel) {
        settings.localModel = draft.localModel;
        local.pipe = null;
        saveSettings();
      }
      loadLocal().catch(function (err) { localLine.textContent = err.message; });
    });
    rm.addEventListener('click', function () { removeLocal(); });
    var localSub = h('div', { class: 'bts-ai-sub' }, [
      h('label', null, ['Model', modelSel]),
      barWrap, localLine,
      h('div', { class: 'bts-ai-row' }, [dl, rm]),
      h('p', { class: 'bts-ai-note', text: 'It downloads once from Hugging Face and the browser keeps it, so later it works offline. On phone data it can take several minutes, so Wi-Fi is best. Older or low-memory phones may not run it; then the built-in rules answer instead. Your notes and files never leave this device in this mode.' })
    ]);
    function paintLocal() {
      var st = status();
      var pct = local.pipe ? 100 : Math.round(local.pct);
      bar.style.width = pct + '%';
      barWrap.setAttribute('aria-valuenow', String(pct));
      localLine.textContent = st.mode === 'local' ? st.label : (local.pipe ? 'Ready offline' : (local.cached ? 'Saved on this device' : 'Not downloaded yet'));
      if (local.error) localLine.textContent = 'Could not start here: ' + local.error;
      dl.disabled = !!local.loading || !!local.pipe;
      dl.textContent = local.pipe ? 'Ready' : (local.loading ? 'Downloading…' : (local.cached ? 'Start it' : 'Download now'));
    }
    local.listeners.push(paintLocal);

    /* cloud section */
    var provSel = h('select', { 'aria-label': 'AI service' });
    Object.keys(PROVIDERS).forEach(function (k) {
      var o = h('option', { value: k, text: PROVIDERS[k].label });
      if (k === draft.provider) o.selected = true;
      provSel.append(o);
    });
    var modelIn = h('input', { type: 'text', autocomplete: 'off', spellcheck: 'false', maxlength: '80' });
    var keyIn = h('input', { type: 'password', autocomplete: 'off', spellcheck: 'false' });
    var rem = h('input', { type: 'checkbox' });
    rem.checked = draft.remember;
    function paintCloud() {
      modelIn.value = draft.models[draft.provider] || PROVIDERS[draft.provider].model;
      keyIn.value = '';
      keyIn.placeholder = getKey(draft.provider) ? 'Key saved for ' + (localStorage.getItem(KEY_PREFIX + draft.provider) ? 'this device' : 'this tab') + ' — type to replace' : PROVIDERS[draft.provider].hint;
    }
    provSel.addEventListener('change', function () { draft.provider = provSel.value; paintCloud(); });
    modelIn.addEventListener('input', function () { draft.models[draft.provider] = modelIn.value.trim(); });
    rem.addEventListener('change', function () { draft.remember = rem.checked; });
    var forget = h('button', { type: 'button', class: 'bts-ai-btn', text: 'Forget all keys' });
    forget.addEventListener('click', function () { forgetKeys(); paintCloud(); renderBadges(); });
    var lockNote = h('p', { class: 'bts-ai-warn' });
    var cloudSub = h('div', { class: 'bts-ai-sub' }, [
      lockNote,
      h('label', null, ['Service', provSel]),
      h('label', null, ['Model name', modelIn]),
      h('label', null, ['Your API key', keyIn]),
      h('label', { class: 'bts-ai-check' }, [rem, 'Remember on this device']),
      h('div', { class: 'bts-ai-row' }, [forget]),
      h('p', { class: 'bts-ai-note', text: 'The key goes only to the service you pick, straight from this browser. Without "Remember" it is forgotten when this tab closes. A remembered key can be read by any page on this web address, so only remember it on your own device. The service bills your account for each request.' })
    ]);

    function refresh() {
      localSub.hidden = draft.mode !== 'local';
      cloudSub.hidden = draft.mode !== 'cloud';
      var allowed = host.cloudAllowed();
      lockNote.hidden = allowed;
      lockNote.textContent = host.cloudLockedText || 'Own-key AI is not available on this plan.';
      paintLocal();
    }

    var save = h('button', { type: 'button', class: 'bts-ai-btn bts-ai-btn-gold', text: 'Save' });
    var close = h('button', { type: 'button', class: 'bts-ai-btn', text: 'Close' });
    save.addEventListener('click', function () {
      if (keyIn.value.trim()) setKey(draft.provider, keyIn.value, draft.remember);
      else if (getKey(draft.provider)) setKey(draft.provider, getKey(draft.provider), draft.remember);
      var modelChanged = draft.localModel !== settings.localModel;
      settings = draft;
      if (modelChanged) { local.pipe = null; local.cached = null; checkCache(); }
      saveSettings();
      dialog.close();
    });
    close.addEventListener('click', function () { dialog.close(); });

    dialog = h('dialog', { class: 'bts-ai-dialog', 'aria-labelledby': 'bts-ai-title' }, [
      h('div', { class: 'bts-ai-in' }, [
        h('h2', { id: 'bts-ai-title', text: 'Studio Settings · AI helpers' }),
        h('p', { text: 'Pick how the helpers in this studio answer. You can change this any time.' }),
        modeBox('rules', 'Built-in rules', 'No AI. Nothing downloads and nothing leaves this device. The helpers still sort, check and fill in using fixed rules.', null),
        modeBox('local', 'Free AI on this device', 'A small AI runs inside this browser. Free and private, but it is a big one-time download.', localSub),
        modeBox('cloud', 'Your own key', 'Claude, OpenAI or Gemini with your own API key. Best for long or tricky jobs.', cloudSub),
        h('div', { class: 'bts-ai-foot' }, [close, save])
      ])
    ]);
    dialog.addEventListener('close', function () {
      local.listeners = local.listeners.filter(function (fn) { return fn !== paintLocal; });
      dialog.remove();
      dialog = null;
    });
    document.body.append(dialog);
    paintCloud();
    refresh();
    dialog.showModal();
  }

  /* ---------- assistant drawer ---------- */

  var drawer = null;

  function scoreTopic(q, topic) {
    var words = q.toLowerCase().match(/[a-z0-9$]+/g) || [];
    var hay = (topic.q + ' ' + (topic.keys || '')).toLowerCase();
    var score = 0;
    words.forEach(function (w) { if (w.length > 2 && hay.indexOf(w) !== -1) score += 1; });
    return score;
  }

  /**
   * opts: { title, intro, topics:[{q, a, keys}], getContext: () => string, system }
   */
  function mountAssistant(opts) {
    ensureCSS();
    if (drawer) return drawer;
    var log = h('div', { class: 'bts-ai-log', 'aria-live': 'polite' });
    var input = h('textarea', { rows: '2', 'aria-label': 'Ask the studio assistant', placeholder: 'Ask how to do something…' });
    var send = h('button', { type: 'submit', class: 'bts-ai-btn bts-ai-btn-gold', text: 'Ask' });
    var form = h('form', { class: 'bts-ai-form' }, [input, send]);
    var chips = h('div', { class: 'bts-ai-chips' });
    var closeBtn = h('button', { type: 'button', class: 'bts-ai-btn', text: 'Close', 'aria-label': 'Close assistant' });
    var panel = h('aside', { class: 'bts-ai-drawer', 'aria-label': opts.title || 'Studio assistant', 'data-open': 'false' }, [
      h('div', { class: 'bts-ai-dh' }, [h('strong', { text: opts.title || 'Studio assistant' }), h('div', { class: 'bts-ai-row' }, [badge(), closeBtn])]),
      log, chips, form
    ]);
    var fab = h('button', { type: 'button', class: 'bts-ai-fab', 'aria-expanded': 'false', text: 'Ask the studio' });

    function say(who, text, via) {
      var node = h('div', { class: 'bts-ai-msg', 'data-who': who }, [text]);
      if (via) node.append(h('small', { text: via }));
      log.append(node);
      log.scrollTop = log.scrollHeight;
      return node;
    }

    function toggle(open) {
      panel.setAttribute('data-open', open ? 'true' : 'false');
      fab.setAttribute('aria-expanded', open ? 'true' : 'false');
      fab.hidden = open;
      if (open) input.focus(); else fab.focus();
    }

    function answer(q) {
      say('me', q);
      var topics = opts.topics || [];
      var best = null, bestScore = 0;
      topics.forEach(function (t) { var s = scoreTopic(q, t); if (s > bestScore) { bestScore = s; best = t; } });
      var thinking = say('ai', 'Thinking…');
      var context = '';
      try { context = typeof opts.getContext === 'function' ? String(opts.getContext() || '') : ''; } catch (err) { context = ''; }
      var system = (opts.system || 'You are the assistant inside Black Titanium Studios tools.') +
        ' Answer in plain, short sentences for someone on a phone. Use only the workspace summary and the help notes given. If you are not sure, say so.';
      var help = topics.map(function (t) { return 'Q: ' + t.q + '\nA: ' + t.a; }).join('\n\n');
      var prompt = 'Help notes:\n' + help.slice(0, 5000) + '\n\nWorkspace summary (this user\'s own data, on their device):\n' + context.slice(0, 6000) + '\n\nQuestion: ' + q;
      ask({ system: system, prompt: prompt, maxTokens: 700 }).then(function (res) {
        if (res && res.text) {
          thinking.textContent = res.text;
          thinking.append(h('small', { text: 'Answered by ' + res.via }));
          return;
        }
        thinking.textContent = (best && bestScore > 0) ? best.a : (opts.fallback || 'I could not match that to a help topic. Try one of the buttons below, or turn on an AI helper in Studio Settings.');
        thinking.append(h('small', { text: 'Built-in help' }));
      }).catch(function (err) {
        thinking.textContent = ((best && bestScore > 0) ? best.a + '\n\n' : '') + '(AI helper problem: ' + err.message + ')';
        thinking.append(h('small', { text: 'Built-in help' }));
      });
    }

    (opts.topics || []).slice(0, 5).forEach(function (t) {
      chips.append(h('button', { type: 'button', class: 'bts-ai-chip', text: t.q, onclick: function () { answer(t.q); } }));
    });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var q = input.value.trim();
      if (!q) return;
      input.value = '';
      answer(q);
    });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit ? form.requestSubmit() : form.dispatchEvent(new Event('submit')); }
    });
    fab.addEventListener('click', function () { toggle(true); });
    closeBtn.addEventListener('click', function () { toggle(false); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && panel.getAttribute('data-open') === 'true') toggle(false); });

    say('ai', opts.intro || 'Hi. Ask me how to use this tool, or what is in your workspace.');
    document.body.append(fab, panel);
    drawer = { open: function () { toggle(true); }, close: function () { toggle(false); }, say: say };
    return drawer;
  }

  /* ---------- configure ---------- */

  function configure(opts) {
    if (opts.app) host.app = opts.app;
    if (typeof opts.cloudAllowed === 'function') host.cloudAllowed = opts.cloudAllowed;
    if (typeof opts.cloudLockedText === 'string') host.cloudLockedText = opts.cloudLockedText;
    if (typeof opts.onChange === 'function') host.onChange = opts.onChange;
    renderBadges();
  }

  checkCache();

  window.StudioAI = {
    configure: configure,
    ask: ask,
    status: status,
    settings: function () { return JSON.parse(JSON.stringify(settings)); },
    openSettings: openSettings,
    badge: badge,
    mountAssistant: mountAssistant,
    extractJSON: extractJSON,
    loadLocal: loadLocal,
    onLocalProgress: function (fn) { local.listeners.push(fn); },
    _internals: { readSettings: readSettings, getKey: getKey, setKey: setKey, PROVIDERS: PROVIDERS, LOCAL_MODELS: LOCAL_MODELS }
  };
})();
