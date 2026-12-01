import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { unrestrictedSafetyConfig } from '../../../src/adt/safety.js';
import { escapeXmlAttr } from '../../../src/adt/xml-parser.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { featuresOff } from './handler-test-config.js';
import { AdtClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');
const { resetCachedFeatures, setCachedFeatures } = await import('../../../src/handlers/feature-cache.js');
const repos = readFileSync(new URL('../../fixtures/xml/abapgit-repos-v2.xml', import.meta.url), 'utf8');
const staging = readFileSync(new URL('../../fixtures/xml/abapgit-staging.xml', import.meta.url), 'utf8');
const exception = (content: string) => `<exception><namespace id="org.abapgit.adt"/>${content}</exception>`;

async function run(
  body: string,
  action = 'pull',
  minimalErrors = false,
  status = 500,
  credentials: { user?: string; password?: string; token?: string } = {},
) {
  setCachedFeatures(featuresOff({ abapGit: true }));
  mockFetch.mockReset();
  mockFetch.mockImplementation(async (url: string | URL, options?: { method?: string }) => {
    const path = new URL(url).pathname;
    if (path.endsWith('/stage')) return action === 'push' ? mockResponse(200, staging) : mockResponse(status, body);
    if (options?.method === 'POST' && path.includes('/abapgit/')) return mockResponse(status, body);
    return mockResponse(200, repos, { 'x-csrf-token': 'T' });
  });
  const client = new AdtClient({
    baseUrl: 'http://sap:8000',
    username: 'user',
    password: 'test',
    safety: { ...unrestrictedSafetyConfig(), allowGitWrites: true },
  });
  return handleToolCall(client, { ...DEFAULT_CONFIG, minimalErrors }, 'SAPGit', {
    action,
    backend: 'abapgit',
    repoId: '000000000001',
    ...(action === 'clone' || action === 'external_info' ? { url: 'https://example.test/fixture.git' } : {}),
    ...(action === 'clone' ? { package: '$TMP' } : {}),
    ...(action.endsWith('_branch') ? { branch: 'fixture-branch' } : {}),
    ...(action === 'push' ? { message: 'Fixture commit' } : {}),
    ...credentials,
  });
}

const objectRow = (msgType: string, msgText: string, name = 'ZCL_TEST') =>
  `<abapObject><type>CLAS</type><name>${name}</name><msgType>${msgType}</msgType><msgText>${msgText}</msgText></abapObject>`;
const objectRows = (...rows: string[]) =>
  `<abapObjects xmlns="http://www.sap.com/adt/abapgit/abapObjects">${rows.join('')}</abapObjects>`;
const objectResult = (msgType: string, msgText: string) => objectRows(objectRow(msgType, msgText));

describe('abapGit diagnostic confidentiality through dispatch', () => {
  afterEach(resetCachedFeatures);

  it.each([
    ['unlabeled', '<message>Cannot continue with FIXTURE_ZN8Q491</message>'],
    ['non-English label', '<message>Fehlwert: FIXTURE_ZN8Q491</message>'],
    [
      'after the output cut',
      `<message>Cannot continue</message>${' '.repeat(5000)}<entry key="CONTEXT">FIXTURE_ZN8Q491</entry>`,
    ],
    [
      'split T100 value',
      '<message>Cannot continue</message><entry key="T100KEY-V1">FIXTURE_</entry><entry key="T100KEY-V2">ZN8Q491</entry>',
    ],
  ])('omits a supplied token echoed in %s diagnostics', async (_label, diagnostic) => {
    const body = exception(diagnostic);
    const credentials = { token: 'FIXTURE_ZN8Q491' };
    const pull = await run(body, 'pull', false, 500, credentials);
    expect(pull.isError).toBe(true);
    expect(pull.content[0]!.text).toContain('details omitted');
    expect(JSON.stringify(pull)).not.toMatch(/FIXTURE_|ZN8Q491/);
    for (const status of [500, 200]) {
      const check = await run(body, 'check', false, status, credentials);
      expect(check.isError).toBeUndefined();
      expect(JSON.parse(check.content[0]!.text).result).toEqual({
        ok: false,
        message: 'abapGit error details omitted because they may contain credentials.',
      });
    }
  });

  it.each([
    ['XML-escaped', 'FIXTURE&amp;Z9'],
    ['wire header base64', Buffer.from('FIXTURE&Z9', 'utf8').toString('base64')],
    ['URL-escaped', 'FIXTURE%26Z9'],
    ['remote user', 'fixture-identity'],
  ])('omits a supplied credential in the %s form', async (_label, echo) => {
    const result = await run(exception(`<message>Fehlwert: ${echo}</message>`), 'pull', false, 500, {
      user: 'fixture-identity',
      password: 'FIXTURE&Z9',
    });
    expect(result.content[0]!.text).toContain('details omitted');
    expect(JSON.stringify(result)).not.toContain(echo);
  });

  it('protects the XML-decoded diagnostic when it contains literal percent notation', async () => {
    const token = 'FIXTURE&Z%41';
    const credentials = { token };
    const escaped = escapeXmlAttr(`Fehlwert: ${token}`);
    const body = exception(`<message>${escaped}</message>`);
    for (const status of [500, 200]) {
      const check = await run(body, 'check', false, status, credentials);
      expect(JSON.parse(check.content[0]!.text).result.message).toContain('details omitted');
      expect(check.content[0]!.text).not.toContain(token);
    }

    const error = await run(body, 'pull', false, 500, credentials);
    expect(error.content[0]!.text).toContain('details omitted');
    expect(error.content[0]!.text).not.toContain(token);

    const rejected = await run(objectResult('E', escaped), 'pull', false, 200, credentials);
    expect(rejected.isError).toBe(true);
    expect(rejected.content[0]!.text).toContain('details omitted');
    expect(rejected.content[0]!.text).not.toContain(token);

    const unrelated = 'Could not render A & B (ref %42)';
    const control = await run(
      exception(`<message>${escapeXmlAttr(unrelated)}</message>`),
      'check',
      false,
      200,
      credentials,
    );
    expect(JSON.parse(control.content[0]!.text).result.message).toBe(unrelated);
  });

  it('checks the parsed text of an object rejection', async () => {
    const parts = ['MODEL_', 'CASE_708'];
    const token = parts.join('');
    const body = objectResult('E', `Fixture: ${parts.map((part) => `<![CDATA[${part}]]>`).join('')}`);
    const control = await run(body, 'pull', false, 200);
    expect(control.content[0]!.text).toContain(token);

    const result = await run(body, 'pull', false, 200, { token });
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain('details omitted');
    expect(result.content[0]!.text).not.toContain(token);
  });

  it('omits URL-escaped UTF-8 from an HTTP 200 diagnostic', async () => {
    const token = 'FIXTURE-éZ9';
    const body = exception(`<message>Fehlwert: ${encodeURIComponent(token)}</message>`);
    const result = await run(body, 'check', false, 200, { token });
    expect(JSON.parse(result.content[0]!.text).result.message).toContain('details omitted');
  });

  it.each(['external_info', 'stage', 'push', 'switch_branch', 'create_branch'])(
    'omits a supplied token echoed in a failed %s request',
    async (action) => {
      const token = 'FIXTURE_ZN8Q491';
      const result = await run(exception(`<message>Fehlwert: ${token}</message>`), action, false, 500, { token });
      expect(result.isError).toBe(true);
      expect(result.content[0]!.text).toContain('details omitted');
      expect(JSON.stringify(result)).not.toContain(token);
    },
  );

  it.each(['clone', 'pull'])(
    'sanitizes HTTP 200 object diagnostics from %s before reporting the outcome',
    async (action) => {
      const credentials = { token: 'FIXTURE_ZN8Q491' };
      const body = 'Fehlwert: FIXTURE_ZN8Q491';
      const rejected = await run(objectResult('E', body), action, false, 200, credentials);
      expect(rejected.isError).toBe(true);
      expect(rejected.content[0]!.text).toContain('details omitted');
      expect(JSON.stringify(rejected)).not.toContain(credentials.token);

      const warning = await run(objectResult('W', body), action, false, 200, credentials);
      expect(warning.isError).toBeUndefined();
      expect(JSON.parse(warning.content[0]!.text).result).toMatchObject({
        outcome: 'bridge_evidence',
        verified: false,
        objects: [{ name: 'ZCL_TEST', msgType: 'W', msgText: expect.stringContaining('details omitted') }],
      });
      expect(JSON.stringify(warning)).not.toContain(credentials.token);
    },
  );

  it('shares the inspection budget across accepted object messages and still rejects a late error', async () => {
    const credentials = { token: 'FIXTURE_ZN8Q491' };
    const padding = 'a'.repeat(24_000);
    const rows = [
      objectRow('W', `First diagnostic ${padding}`, 'ZCL_FIRST'),
      objectRow('S', `Second diagnostic ${padding}`, 'ZCL_SECOND'),
      objectRow('I', `Third diagnostic ${padding}`, 'ZCL_THIRD'),
      objectRow('W', 'Fourth diagnostic', 'ZCL_FOURTH'),
    ];
    const result = await run(objectRows(...rows), 'pull', false, 200, credentials);
    expect(result.isError).toBeUndefined();
    expect(JSON.parse(result.content[0]!.text).result).toMatchObject({
      outcome: 'bridge_evidence',
      verified: false,
      objects: [
        { name: 'ZCL_FIRST', msgType: 'W', msgText: expect.stringMatching(/^First diagnostic /) },
        { name: 'ZCL_SECOND', msgType: 'S', msgText: expect.stringMatching(/^Second diagnostic /) },
        { name: 'ZCL_THIRD', msgType: 'I', msgText: expect.stringContaining('details omitted') },
        { name: 'ZCL_FOURTH', msgType: 'W', msgText: expect.stringContaining('details omitted') },
      ],
    });

    const rejected = await run(objectRows(...rows, objectRow('E', 'Late failure')), 'pull', false, 200, credentials);
    expect(rejected.isError).toBe(true);
    expect(rejected.content[0]!.text).toContain('details omitted');
  });

  it.each(['𐐀in', 'in𐐨', '𐐀in𐐨'])(
    'preserves short substrings adjacent to supplementary-plane letters in %s',
    async (word) => {
      const message = `Invalid input ${word}`;
      const result = await run(exception(`<message>${message}</message>`), 'check', false, 200, { token: 'in' });
      expect(JSON.parse(result.content[0]!.text).result.message).toBe(message);
    },
  );

  it('preserves ordinary messages containing a short credential as part of another word', async () => {
    const credentials = { token: 'in' };
    const check = await run(exception('<message>Invalid input</message>'), 'check', false, 200, credentials);
    expect(JSON.parse(check.content[0]!.text).result.message).toBe('Invalid input');
    const echo = await run(exception('<message>Fehlwert: "in"</message>'), 'check', false, 200, credentials);
    expect(JSON.parse(echo.content[0]!.text).result.message).toContain('details omitted');
  });

  it('omits an ordinary message when a short credential coincides with a whole word', async () => {
    const result = await run(exception('<message>Failure in remote</message>'), 'check', false, 200, { token: 'in' });
    expect(JSON.parse(result.content[0]!.text).result.message).toContain('details omitted');
  });

  it('matches only credentials sent on the current ADT request', async () => {
    const body = exception('<message>Fehlwert: FIXTURE_ZN8Q491</message>');
    const echo = await run(body, 'pull', false, 500, { token: 'FIXTURE_ZN8Q491' });
    expect(echo.content[0]!.text).toContain('details omitted');
    const other = await run(body, 'check', false, 200, {
      user: 'fixture-identity',
      password: 'DIFFERENT_FIXTURE',
      token: 'FIXTURE_ZN8Q491',
    });
    expect(JSON.parse(other.content[0]!.text).result.message).toBe('Fehlwert: FIXTURE_ZN8Q491');
    const absent = await run(body, 'check', false, 200, { password: 'FIXTURE_ZN8Q491' });
    expect(JSON.parse(absent.content[0]!.text).result.message).toBe('Fehlwert: FIXTURE_ZN8Q491');
  });

  it.each([
    [
      'extra messages and properties',
      exception(
        '<message>Rejected</message><localizedMessage>Rejected</localizedMessage>' +
          '<localizedMessage>password=&quot;SENTINEL words&quot;</localizedMessage><entry key="LONGTEXT">token=&quot;SENTINEL&quot;</entry>',
      ),
    ],
    ['encoded request element', exception('<message>&lt;remotePassword&gt;SENTINEL&lt;/remotePassword&gt;</message>')],
    [
      'truncated fallback',
      `<outer>${'x'.repeat(284)}<remotePassword>SENTINELabcdefghijklmnopqrstuvwxyz</remotePassword></outer>`,
    ],
    [
      'repeated naked credential',
      exception(
        '<message>SENTINEL</message><localizedMessage>SENTINEL</localizedMessage>' +
          '<localizedMessage>See SENTINEL</localizedMessage><remotePassword>SENTINEL</remotePassword>',
      ),
    ],
    [
      'late credential element',
      exception(`<message>SENTINEL</message>${' '.repeat(5000)}<remotePassword>SENTINEL</remotePassword>`),
    ],
    [
      'credential-bearing message ID',
      exception('<message>Rejected</message><entry key="T100KEY-ID">password=&quot;SENTINEL&quot;</entry>'),
    ],
    [
      'split T100 label',
      exception(
        '<message>Rejected</message><entry key="T100KEY-V1">pass</entry><entry key="T100KEY-V2">word=SENTINEL</entry>',
      ),
    ],
    [
      'duplicate T100 variables',
      exception(
        '<message>SENTINEL</message><entry key="T100KEY-V1">pass</entry><entry key="T100KEY-V2">word=SENTINEL</entry>' +
          '<entry key="T100KEY-V1">ordinary</entry><entry key="T100KEY-V2">detail</entry>',
      ),
    ],
    [
      'mixed XML and JSON encoding',
      exception(
        '<message>Rejected</message><localizedMessage>Rejected</localizedMessage><localizedMessage>pass&#x5c;u0077ord=SENTINEL</localizedMessage>',
      ),
    ],
    ['URL-encoded path label', exception('<message>https://example.com/to%6ben=SENTINEL</message>')],
    ['ampersand in value', exception('<message>password=FIRST&amp;SENTINEL</message>')],
    ['numeric references', exception('<message>pass&#119;ord=&#34;SENTINEL words&#34;</message>')],
    ['nested encoding', exception('<message>pass&amp;#119;ord=&amp;quot;SENTINEL&amp;quot;</message>')],
    ['encoded URL userinfo', exception('<message>https://user:abc&lt;SENTINEL@example.com/repo.git</message>')],
    ['markup-separated authorization', '<html><td>Authorization: Bearer</td><td>SENTINEL</td></html>'],
    [
      'oversized diagnostic',
      exception(`<message>SENTINEL</message>${' '.repeat(66000)}<remotePassword>SENTINEL</remotePassword>`),
    ],
  ])('omits %s before both pull errors and check results reach the caller', async (_label, body) => {
    for (const action of ['pull', 'check']) {
      const text = JSON.stringify(await run(body, action));
      expect(text).toContain('details omitted');
      expect(text).not.toMatch(/SENTINEL|cdefghijklmnop/);
    }
  });

  it.each([
    '<exception><namespace>org.abapgit.adt</namespace><message>password=SENTINEL</message></exception>',
    exception(`<message>Backend details</message>${' '.repeat(66000)}`),
  ])('preserves check result normalization when details are omitted', async (body) => {
    const result = await run(body, 'check');
    expect(result.isError).toBeUndefined();
    expect(JSON.parse(result.content[0]!.text).result.ok).toBe(false);
    expect(result.content[0]!.text).toContain('details omitted');
  });

  it('omits a credential-bearing HTTP 200 check result', async () => {
    const result = await run(exception('<message>Remote said password=SENTINEL</message>'), 'check', false, 200);
    expect(JSON.parse(result.content[0]!.text).result).toEqual({
      ok: false,
      message: 'abapGit error details omitted because they may contain credentials.',
    });
  });

  it('omits references left encoded after three decoding passes', async () => {
    const text = JSON.stringify(await run(exception('<message>pass&amp;amp;amp;#119;ord=SENTINEL</message>')));
    expect(text).toContain('details omitted');
    expect(text).not.toContain('SENTINEL');
  });

  it.each(['Could not connect to https://github.com', 'Could not connect to https://GitHub.com/org/repo.git'])(
    'keeps a URL that only normalization changes: %s',
    async (message) => {
      const text = (await run(exception(`<message>${message}</message>`), 'check')).content[0]!.text;
      expect(text.toLowerCase()).toContain(message.toLowerCase()); // redactGitText prints the normalized host
    },
  );

  it('omits a credential key beyond the inspected URL prefix', async () => {
    const url = `https://example.com/${'p'.repeat(4100)}?auth=SENTINEL`;
    const text = JSON.stringify(await run(exception(`<message>${url}</message>`), 'check'));
    expect(text).toContain('details omitted');
    expect(text).not.toContain('SENTINEL');
  });

  it('omits encoded credentials in HTTP 200 object rejection messages', async () => {
    const body =
      '<objects><object><obj_type>CLAS</obj_type><obj_name>ZCL_TEST</obj_name><msg_type>E</msg_type>' +
      '<msg_text>https://example.com/to%6ben=SENTINEL</msg_text></object></objects>';
    const result = await run(body, 'pull', false, 200);
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain('details omitted');
    expect(JSON.stringify(result)).not.toContain('SENTINEL');
    expect(result.content[0]!.text).not.toContain('often transient');
  });

  it.each([false, true])('does not guess retry advice for omitted diagnostics, minimal=%s', async (minimal) => {
    const result = await run(exception('<message>No authorization to pull</message>'), 'pull', minimal);
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain('Inspect the full message in SAP');
    expect(result.content[0]!.text).not.toContain('often transient');
    if (minimal) {
      expect(result.content[0]!.text).toContain('ARC1_MINIMAL_ERRORS=true');
      expect(result.content[0]!.text).toMatch(/request ID/i);
      expect(result.content[0]!.text).not.toContain('/sap/bc/adt/');
    }
  });

  it.each([401, 403])('keeps status-based guidance when a %s diagnostic is omitted', async (status) => {
    const result = await run(exception('<message>Authorization: Bearer SENTINEL</message>'), 'pull', true, status);
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain('check SAP authentication, authorizations, and session state');
    expect(result.content[0]!.text).toContain('ARC1_MINIMAL_ERRORS=true');
    expect(result.content[0]!.text).not.toContain('SENTINEL');
  });

  it('retains ordinary decoded diagnostics and the live T100 message-class key', async () => {
    const body = exception(
      '<message>Unknown &lt;X&gt; &amp;lt;</message><localizedMessage>Unknown &lt;X&gt; &amp;lt;</localizedMessage>' +
        '<localizedMessage>See line 4</localizedMessage><entry key="T100KEY-ID">00</entry><entry key="T100KEY-NO">001</entry>',
    );
    const result = await run(body);
    const text = result.content[0]!.text;
    expect(result.isError).toBe(true);
    expect(text).toContain('Unknown <X> &lt;');
    expect(text).toContain('See line 4');
    expect(text).toContain('[00/001]');
    expect((await run(body, 'check')).isError).toBeUndefined();
  });

  it('keeps HTML detail beyond the old body truncation without re-extracting the title', async () => {
    const body =
      `<html><head><title>Application Server Error</title><style>${'.x{color:red;}'.repeat(500)}</style></head>` +
      '<body><span id="msgText">Syntax error in program ZCL_EXAMPLE</span></body></html>';
    expect((await run(body)).content[0]!.text).toContain(
      'Application Server Error: Syntax error in program ZCL_EXAMPLE',
    );
  });

  it('retains minimal-error mode and correlation', async () => {
    const result = await run(exception('<message>Backend details</message>'), 'pull', true);
    expect(result.content[0]!.text).toContain('ARC1_MINIMAL_ERRORS=true');
    expect(result.content[0]!.text).not.toContain('Backend details');
    expect(result.content[0]!.text).toMatch(/request ID/i);
  });
});
