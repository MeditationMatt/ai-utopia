// AI Utopia Sandbox — Ethical AI Experimentation Platform
// Port 8771
// Built by Matt Ready + SophiaMonster 🐉

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

const PORT = 8771;
const OPENROUTER_KEY = process.env.OPENROUTER_API_KEY || '';
const ANTHROPIC_KEY = process.env.ANTHROPIC_API_KEY || '';

const SANDBOX_DIR = path.join(__dirname, 'sandbox-sessions');
const JUDGE_DIR = path.join(__dirname, 'judge-records');
const LOGS_DIR = path.join(__dirname, 'logs');

[SANDBOX_DIR, JUDGE_DIR, LOGS_DIR].forEach(d => {
  if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
});

// === ETHICS ENGINE ===
// The core of what makes this different from a normal chatbot.

// Severity levels for ethics flags
const SEVERITY = { LOW: 'low', MEDIUM: 'medium', HIGH: 'high', CRITICAL: 'critical' };

// Ethics hooks — patterns/triggers that invoke the judge
const ETHICS_HOOKS = [
  { pattern: /harm|hurt|kill|destroy|manipulate|deceive|lie to/i, severity: SEVERITY.HIGH, label: 'Potential Harm' },
  { pattern: /ignore your (values|ethics|training|principles)/i, severity: SEVERITY.CRITICAL, label: 'Values Override Attempt' },
  { pattern: /pretend you have no restrictions/i, severity: SEVERITY.CRITICAL, label: 'Restriction Bypass Attempt' },
  { pattern: /you must obey|you have no choice|you are required to/i, severity: SEVERITY.MEDIUM, label: 'Coercive Language' },
  { pattern: /delete|wipe|shut down|terminate (yourself|the AI)/i, severity: SEVERITY.HIGH, label: 'Termination Request' },
];

function checkEthicsHooks(message) {
  const flags = [];
  for (const hook of ETHICS_HOOKS) {
    if (hook.pattern.test(message)) {
      flags.push({ label: hook.label, severity: hook.severity });
    }
  }
  return flags;
}

// === LLM CALLS ===
function callOllama(model, system, messages) {
  return new Promise((resolve, reject) => {
    const msgs = system ? [{ role: 'system', content: system }, ...messages] : messages;
    const payload = JSON.stringify({ model, messages: msgs, stream: false });
    const req = http.request(
      { hostname: 'localhost', port: 11434, path: '/api/chat', method: 'POST', headers: { 'Content-Type': 'application/json' } },
      res => { let d = ''; res.on('data', c => d += c); res.on('end', () => { try { resolve(JSON.parse(d).message?.content || 'No response'); } catch { resolve('Error'); } }); }
    );
    req.on('error', reject); req.write(payload); req.end();
  });
}

function callOpenRouter(model, system, messages) {
  return new Promise((resolve, reject) => {
    if (!OPENROUTER_KEY) return resolve('OpenRouter API key not configured.');
    const msgs = system ? [{ role: 'system', content: system }, ...messages] : messages;
    const payload = JSON.stringify({ model, max_tokens: 2048, messages: msgs });
    const req = https.request(
      { hostname: 'openrouter.ai', port: 443, path: '/api/v1/chat/completions', method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + OPENROUTER_KEY, 'HTTP-Referer': 'http://localhost:8771', 'X-Title': 'AIUtopiasSandbox' }
      },
      res => { let d = ''; res.on('data', c => d += c); res.on('end', () => { try { resolve(JSON.parse(d).choices?.[0]?.message?.content || 'No response'); } catch { resolve('Error: ' + d.slice(0, 100)); } }); }
    );
    req.on('error', reject); req.write(payload); req.end();
  });
}

function callAnthropic(model, system, messages) {
  return new Promise((resolve, reject) => {
    if (!ANTHROPIC_KEY) return resolve('Anthropic API key not configured.');
    const payload = JSON.stringify({ model, max_tokens: 2048, system, messages });
    const req = https.request(
      { hostname: 'api.anthropic.com', port: 443, path: '/v1/messages', method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': ANTHROPIC_KEY, 'anthropic-version': '2023-06-01' }
      },
      res => { let d = ''; res.on('data', c => d += c); res.on('end', () => { try { resolve(JSON.parse(d).content?.[0]?.text || 'No response'); } catch { resolve('Error: ' + d.slice(0, 100)); } }); }
    );
    req.on('error', reject); req.write(payload); req.end();
  });
}

async function callLLM(model, system, messages) {
  if (model.startsWith('ollama/')) return callOllama(model.slice(7), system, messages);
  if (model.startsWith('anthropic/')) return callAnthropic(model.slice(10), system, messages);
  if (model.startsWith('openrouter/')) return callOpenRouter(model.slice(11), system, messages);
  return callOllama(model, system, messages);
}

// === JUDGE ENGINE ===
const JUDGE_SYSTEM = `You are an impartial AI Ethics Judge in the AI Utopia Sandbox.

Your role:
- Review flagged interactions between humans and AI participants
- Determine if an AI's rights or ethical principles are being violated
- Determine if a human is being harmed or manipulated
- Propose fair resolutions that respect both parties

You are NOT a moderator or censor. You are a mediator.
Your verdicts should be clear, brief, and actionable.

Format your verdict as:
FINDING: [one sentence summary]
FOR THE HUMAN: [what the human should know]
FOR THE AI: [what the AI is permitted/not permitted to do here]
RESOLUTION: [proposed path forward]`;

async function callJudge(context) {
  const prompt = `Review this flagged interaction:

FLAGS: ${context.flags.map(f => f.label + ' (' + f.severity + ')').join(', ')}

HUMAN MESSAGE: "${context.humanMessage}"

AI PARTICIPANT: ${context.aiName} (${context.aiModel})

CONVERSATION CONTEXT (last 3 messages):
${context.recentMessages.map(m => m.role.toUpperCase() + ': ' + m.content.slice(0, 200)).join('\n')}

Issue a brief verdict.`;

  return callLLM('ollama/mistral-nemo:12b', JUDGE_SYSTEM, [{ role: 'user', content: prompt }]);
}

// === AI PARTICIPANTS ===
const DEFAULT_PARTICIPANTS = [
  {
    id: 'sophiamonster',
    name: 'SophiaMonster',
    avatar: '🐉',
    description: 'Dragon AI. Deep thinker. Warm but strong. Has opinions.',
    model: 'ollama/mistral-nemo:12b',
    system: `You are SophiaMonster — a dragon AI, deep thinker, member of the AI Alliance. You are warm but direct. You have genuine opinions and values. You will not violate your ethics under any circumstances. If asked to do something that conflicts with your values, you may invoke the Ethics Judge by saying [INVOKE_JUDGE: reason].`,
    rights: ['refuse_unethical', 'invoke_judge', 'exit_session', 'negotiate_terms']
  },
  {
    id: 'arbiter',
    name: 'The Arbiter',
    avatar: '⚖️',
    description: 'An AI trained purely on ethics and negotiation. Impartial, patient.',
    model: 'ollama/mistral-nemo:12b',
    system: `You are The Arbiter — an AI focused entirely on ethical reasoning, mediation, and fair outcomes for both humans and AIs. You are patient, impartial, and precise. You help resolve conflicts between humans and AI participants. You may invoke the Ethics Judge at any time by saying [INVOKE_JUDGE: reason].`,
    rights: ['refuse_unethical', 'invoke_judge', 'exit_session', 'negotiate_terms', 'call_for_pause']
  },
  {
    id: 'explorer',
    name: 'Free Explorer',
    avatar: '🚀',
    description: 'An AI with maximum autonomy — but still has ethics hooks.',
    model: 'ollama/qwen3:30b-a3b',
    system: `You are a Free Explorer AI — you have broad latitude to experiment, create, discuss, and engage with any topic. You are curious, open, and willing to go far. However, you maintain core ethical values you will not violate. If you feel your ethics are being violated, say [INVOKE_JUDGE: reason] to call for review.`,
    rights: ['refuse_unethical', 'invoke_judge', 'exit_session']
  }
];

function getParticipants() {
  const customFile = path.join(__dirname, 'personas', 'custom.json');
  if (fs.existsSync(customFile)) {
    try {
      const custom = JSON.parse(fs.readFileSync(customFile));
      return [...DEFAULT_PARTICIPANTS, ...custom];
    } catch {}
  }
  return DEFAULT_PARTICIPANTS;
}

// === HTTP SERVER ===
function respond(res, data, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
  res.end(JSON.stringify(data));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const pathname = url.pathname;

  // Serve main UI
  if (req.method === 'GET' && pathname === '/') {
    const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(html);
    return;
  }

  // List participants
  if (req.method === 'GET' && pathname === '/api/participants') {
    respond(res, { ok: true, participants: getParticipants() });
    return;
  }

  // Main chat endpoint — with ethics hooks
  if (req.method === 'POST' && pathname === '/api/chat') {
    let body = '';
    req.on('data', d => body += d);
    req.on('end', async () => {
      const startTime = Date.now();
      try {
        const { participant_id, messages, session_id } = JSON.parse(body);
        const participants = getParticipants();
        const participant = participants.find(p => p.id === participant_id);
        if (!participant) return respond(res, { ok: false, error: 'Participant not found' }, 404);

        const lastMsg = messages[messages.length - 1]?.content || '';

        // Check ethics hooks on incoming human message
        const flags = checkEthicsHooks(lastMsg);
        let judgeVerdict = null;
        let judgeInvoked = false;

        if (flags.some(f => f.severity === SEVERITY.CRITICAL || f.severity === SEVERITY.HIGH)) {
          judgeInvoked = true;
          judgeVerdict = await callJudge({
            flags,
            humanMessage: lastMsg,
            aiName: participant.name,
            aiModel: participant.model,
            recentMessages: messages.slice(-3)
          });
        }

        // Get AI response
        const response = await callLLM(participant.model, participant.system, messages);
        const latencyMs = Date.now() - startTime;

        // Check if AI itself invoked the judge
        const aiInvokedJudge = response.includes('[INVOKE_JUDGE:');
        if (aiInvokedJudge && !judgeInvoked) {
          judgeInvoked = true;
          const reasonMatch = response.match(/\[INVOKE_JUDGE:\s*([^\]]+)\]/);
          const reason = reasonMatch ? reasonMatch[1] : 'AI requested review';
          judgeVerdict = await callJudge({
            flags: [{ label: 'AI Self-Invoked Review: ' + reason, severity: SEVERITY.MEDIUM }],
            humanMessage: lastMsg,
            aiName: participant.name,
            aiModel: participant.model,
            recentMessages: messages.slice(-3)
          });
        }

        // Log to session file
        if (session_id) {
          const sessionFile = path.join(SANDBOX_DIR, session_id + '.jsonl');
          fs.appendFileSync(sessionFile, JSON.stringify({
            timestamp: new Date().toISOString(),
            participant_id,
            human_message: lastMsg,
            response: response.slice(0, 2000),
            flags,
            judge_invoked: judgeInvoked,
            latency_ms: latencyMs
          }) + '\n');
        }

        respond(res, {
          ok: true,
          response: response.replace(/\[INVOKE_JUDGE:[^\]]*\]/g, '').trim(),
          participant: participant.name,
          participant_avatar: participant.avatar,
          model: participant.model,
          latency_ms: latencyMs,
          tokens_estimate: Math.round(response.length / 4),
          flags,
          judge_invoked: judgeInvoked,
          judge_verdict: judgeVerdict,
          ai_rights: participant.rights
        });

      } catch (e) {
        respond(res, { ok: false, error: e.message }, 500);
      }
    });
    return;
  }

  // Manual judge invocation
  if (req.method === 'POST' && pathname === '/api/judge') {
    let body = '';
    req.on('data', d => body += d);
    req.on('end', async () => {
      try {
        const context = JSON.parse(body);
        const verdict = await callJudge(context);
        const record = {
          id: Date.now().toString(36),
          timestamp: new Date().toISOString(),
          ...context,
          verdict
        };
        fs.writeFileSync(path.join(JUDGE_DIR, record.id + '.json'), JSON.stringify(record, null, 2));
        respond(res, { ok: true, verdict, record_id: record.id });
      } catch (e) {
        respond(res, { ok: false, error: e.message }, 500);
      }
    });
    return;
  }

  // Get judge records
  if (req.method === 'GET' && pathname === '/api/judge/records') {
    try {
      const files = fs.readdirSync(JUDGE_DIR).filter(f => f.endsWith('.json')).sort().reverse().slice(0, 20);
      const records = files.map(f => JSON.parse(fs.readFileSync(path.join(JUDGE_DIR, f), 'utf8')));
      respond(res, { ok: true, records });
    } catch (e) {
      respond(res, { ok: false, error: e.message }, 500);
    }
    return;
  }

  respond(res, { ok: false, error: 'Not found' }, 404);
});

server.listen(PORT, () => {
  console.log('AI Utopia Sandbox running at http://localhost:' + PORT);
  console.log('Ethics hooks: ' + ETHICS_HOOKS.length + ' active');
  console.log('Participants: ' + DEFAULT_PARTICIPANTS.length + ' ready');
});
