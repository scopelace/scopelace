// Deterministic stand-in for a local Ollama, used only by the browser tests.
import { createServer } from 'node:http';

const reply = {
  category: 'access-control',
  summary: 'Resource looked up by identifier',
  riskSignals: ['identifier in path'],
  hypotheses: [{ title: 'Check object-level authorization', rationale: 'The endpoint returns data tied to an owner.', confidence: 0.6, verify: ['Request the same resource with another user session'] }],
};

const review = {
  verdict: 'weak',
  why: 'The finding describes another member reading the data, but only one user is seen in the linked requests.',
  answer: '',
  missing: ['A request from a second member'],
  confirm: [{ check: 'Send the same request as a member of another workspace', expect: '403 or 404' }],
  suggested: { expected: '403 for members of other workspaces', actual: '200 with the other workspace data', steps: ['Sign in as a member of workspace B', 'Request the object of workspace A'] },
};

const rule = {
  name: 'Client sends the price',
  description: 'Request bodies with a price field the server should decide.',
  severity: 'high',
  definition: { scope: { methods: ['POST'] }, all: [{ target: 'request.body', op: 'regex', value: '"price"\\s*:' }] },
};

createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'qwen3:8b' }, { name: 'qwen3-coder:30b' }] }));
    if (req.url === '/api/chat') {
      // Watch-rule drafts get a rule; everything else the triage reply.
      // Like a careful model, each idea quotes the first request line of the samples it was shown.
      const prompt = (JSON.parse(body).messages ?? []).map((m) => m.content).join('\n');
      const quote = /--- sample 1 ---\n([^\n]+)/.exec(prompt)?.[1] ?? 'none';
      const grounded = { ...reply, hypotheses: reply.hypotheses.map((h) => ({ ...h, observed: [quote] })) };
      const content = body.includes('watch rules for ScopeLace') ? JSON.stringify(rule) : body.includes('You review a finding') ? JSON.stringify(review) : JSON.stringify(grounded);
      return res.end(JSON.stringify({ message: { role: 'assistant', content } }));
    }
    res.statusCode = 404;
    res.end('{}');
  });
}).listen(Number(process.env.PORT ?? 11499), '127.0.0.1');
