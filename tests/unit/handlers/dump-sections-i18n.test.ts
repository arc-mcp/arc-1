import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { parseDumpDetail } = await import('../../../src/adt/diagnostics.js');
const { handleToolCall } = await import('../../../src/handlers/dispatch.js');
const { resetCachedFeatures } = await import('../../../src/handlers/feature-cache.js');

const ZH_DUMP_XML = `<?xml version="1.0" encoding="utf-8"?>
<dump:dump xmlns:dump="http://www.sap.com/adt/categories/dump" error="RAISE_SHORTDUMP" author="DEVUSER" exception="CX_DEMO" terminatedProgram="ZDEMO_PROG" datetime="2026-04-01T10:00:00Z" language="ZH">
  <dump:chapters>
    <dump:chapter name="kap5" title="系统环境" category="用户视图" line="16" chapterOrder="6" categoryOrder="1"/>
    <dump:chapter name="kap1" title="发生了什么？" category="用户视图" line="4" chapterOrder="2" categoryOrder="1"/>
    <dump:chapter name="kap2" title="我能做什么？" category="用户视图" line="7" chapterOrder="3" categoryOrder="1"/>
    <dump:chapter name="kap0" title="短文本" category="ABAP 开发人员视图" line="1" chapterOrder="1" categoryOrder="2"/>
    <dump:chapter name="kap3" title="错误分析" category="ABAP 开发人员视图" line="10" chapterOrder="4" categoryOrder="2"/>
    <dump:chapter name="kap4" title="如何更正此错误" category="ABAP 开发人员视图" line="13" chapterOrder="5" categoryOrder="2"/>
    <dump:chapter name="kap8" title="源代码提取" category="ABAP 开发人员视图" line="19" chapterOrder="9" categoryOrder="2"/>
    <dump:chapter name="kap11" title="活动调用/事件" category="ABAP 开发人员视图" line="23" chapterOrder="11" categoryOrder="2"/>
    <dump:chapter name="kap13" title="SAP 内核中的活动调用" category="内部视图" line="27" chapterOrder="13" categoryOrder="3"/>
  </dump:chapters>
</dump:dump>`;

const ZH_DUMP_TEXT = [
  '短文本',
  'ZH short text',
  '',
  '发生了什么？',
  'ZH what happened',
  '',
  '我能做什么？',
  'ZH what can I do',
  '',
  '错误分析',
  'ZH error analysis keep\\',
  '  literal backslash',
  '如何更正此错误',
  'ZH how to correct',
  '',
  '系统环境',
  'ZH system env',
  '',
  '源代码提取',
  '  lv_val = call_long_method(\\',
  '    iv_param = 1 ).',
  '',
  '活动调用/事件',
  '  1 METHOD ZCL_DEMO=>RUN\\',
  '    LINE 42',
  '',
  'SAP 内核中的活动调用',
  '  dw.sap+0x123\\',
  '    frame_tail',
].join('\n');

function mockDumpDetail(xml: string, formattedText: string) {
  mockFetch.mockImplementation((url: string | URL) => {
    const urlStr = String(url);
    if (urlStr.includes('/runtime/dump/DUMP_ID/formatted')) {
      return Promise.resolve(mockResponse(200, formattedText, { 'x-csrf-token': 'T' }));
    }
    if (urlStr.includes('/runtime/dump/DUMP_ID')) {
      return Promise.resolve(mockResponse(200, xml, { 'x-csrf-token': 'T' }));
    }
    return Promise.resolve(mockResponse(404, 'not found'));
  });
}

const callDumpDetail = (extra: Record<string, unknown> = {}) =>
  handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPDiagnose', {
    action: 'dumps',
    id: 'DUMP_ID',
    ...extra,
  });

beforeEach(() => {
  vi.restoreAllMocks();
  resetCachedFeatures();
  mockFetch.mockReset();
});

describe('SAPDiagnose dump sections under non-English logon languages', () => {
  it('selects standard focused default chapters by language-independent kap IDs', async () => {
    mockDumpDetail(ZH_DUMP_XML, ZH_DUMP_TEXT);

    const result = await callDumpDetail();
    expect(result.isError).toBeUndefined();

    const parsed = JSON.parse(result.content[0]!.text);
    expect(parsed.selectedSectionIds).toEqual(['kap0', 'kap1', 'kap3', 'kap8', 'kap11']);
    expect(parsed.sections.kap0).toContain('ZH short text');
    expect(parsed.sections.kap8).toContain('源代码提取');
    expect(parsed.sections.kap11).toContain('活动调用/事件');
    expect(parsed.sections).not.toHaveProperty('kap2');
    expect(parsed.sections).not.toHaveProperty('kap4');
  });

  it('resolves explicit localized section titles (Chinese, full-width punctuation, partial, and mixed with IDs)', async () => {
    mockDumpDetail(ZH_DUMP_XML, ZH_DUMP_TEXT);

    const exactResult = await callDumpDetail({ sections: ['错误分析', '源代码提取'] });
    expect(exactResult.isError).toBeUndefined();
    const exactParsed = JSON.parse(exactResult.content[0]!.text);
    expect(exactParsed.selectedSectionIds).toEqual(['kap3', 'kap8']);

    const fuzzyAndMixed = await callDumpDetail({
      sections: ['发生了什么', '活动调用', 'kap0'],
    });
    expect(fuzzyAndMixed.isError).toBeUndefined();
    const fuzzyParsed = JSON.parse(fuzzyAndMixed.content[0]!.text);
    expect(fuzzyParsed.selectedSectionIds).toEqual(['kap1', 'kap11', 'kap0']);
  });

  it('matches accented, NFD-decomposed, and Japanese localized titles', async () => {
    const intlXml = `<?xml version="1.0" encoding="utf-8"?>
<dump:dump xmlns:dump="http://www.sap.com/adt/categories/dump" error="ERR" author="DEV" exception="" terminatedProgram="ZPROG" datetime="2026-04-01T10:00:00Z">
  <dump:chapters>
    <dump:chapter name="kap0" title="Übersicht" category="Dev" line="1" chapterOrder="1" categoryOrder="1"/>
    <dump:chapter name="kap3" title="エラー分析" category="Dev" line="4" chapterOrder="2" categoryOrder="1"/>
    <dump:chapter name="kap8" title="Quelltextauszug" category="Dev" line="7" chapterOrder="3" categoryOrder="1"/>
  </dump:chapters>
</dump:dump>`;
    const intlText = ['Übersicht', 'DE overview', '', 'エラー分析', 'JA error', '', 'Quelltextauszug', 'DE code'].join(
      '\n',
    );
    mockDumpDetail(intlXml, intlText);

    // Pass NFD-decomposed U + combining diaeresis, NFKC half-width katakana, German title, and full-width ASCII ID.
    const result = await callDumpDetail({ sections: ['U\u0308bersicht', 'ｴﾗｰ分析', 'Quelltextauszug'] });
    expect(result.isError).toBeUndefined();
    const parsed = JSON.parse(result.content[0]!.text);
    expect(parsed.selectedSectionIds).toEqual(['kap0', 'kap3', 'kap8']);

    const fullWidthId = await callDumpDetail({ sections: ['ｋａｐ８'] });
    expect(fullWidthId.isError).toBeUndefined();
    expect(JSON.parse(fullWidthId.content[0]!.text).selectedSectionIds).toEqual(['kap8']);
  });

  it('handles uppercase kap IDs, skips empty sections, and does not pull kap13 when kap11 is absent', async () => {
    const partialXml = `<?xml version="1.0" encoding="utf-8"?>
<dump:dump xmlns:dump="http://www.sap.com/adt/categories/dump" error="ERR" author="DEV" exception="" terminatedProgram="ZPROG" datetime="2026-04-01T10:00:00Z">
  <dump:chapters>
    <dump:chapter name="KAP0" title="Short Text" category="Dev" line="1" chapterOrder="1" categoryOrder="1"/>
    <dump:chapter name="kap1" title="What happened?" category="Dev" line="3" chapterOrder="2" categoryOrder="1"/>
    <dump:chapter name="kap3" title="Error analysis" category="Dev" line="4" chapterOrder="3" categoryOrder="1"/>
    <dump:chapter name="kap13" title="Active Calls in SAP Kernel" category="Internal" line="7" chapterOrder="4" categoryOrder="2"/>
  </dump:chapters>
</dump:dump>`;
    // Line 3 is blank so kap1 slices to an empty string; kap11 is absent while kap13 is present.
    const partialText = ['Short Text', 'S1', '', 'Error analysis', 'E1', '', 'Active Calls in SAP Kernel', 'K1'].join(
      '\n',
    );
    mockDumpDetail(partialXml, partialText);

    const result = await callDumpDetail();
    expect(result.isError).toBeUndefined();
    const parsed = JSON.parse(result.content[0]!.text);
    expect(parsed.selectedSectionIds).toEqual(['KAP0', 'kap3']);
    expect(parsed.sections).not.toHaveProperty('kap1');
    expect(parsed.sections).not.toHaveProperty('kap13');
  });

  it('ignores punctuation-only section candidates and falls back to focused defaults', async () => {
    mockDumpDetail(ZH_DUMP_XML, ZH_DUMP_TEXT);

    const result = await callDumpDetail({ sections: ['？？？', '---'] });
    expect(result.isError).toBeUndefined();
    const parsed = JSON.parse(result.content[0]!.text);
    expect(parsed.selectedSectionIds).toEqual(['kap0', 'kap1', 'kap3', 'kap8', 'kap11']);
  });

  it('preserves English title fallback when chapter IDs are non-standard', async () => {
    const customXml = `<?xml version="1.0" encoding="utf-8"?>
<dump:dump xmlns:dump="http://www.sap.com/adt/categories/dump" error="ERR" author="DEV" exception="" terminatedProgram="ZPROG" datetime="2026-04-01T10:00:00Z">
  <dump:chapters>
    <dump:chapter name="custom_intro" title="Short Text" category="Dev" line="1" chapterOrder="1" categoryOrder="1"/>
    <dump:chapter name="custom_noise" title="System environment" category="Dev" line="4" chapterOrder="2" categoryOrder="1"/>
    <dump:chapter name="custom_stack" title="Call Stack" category="Dev" line="7" chapterOrder="3" categoryOrder="1"/>
  </dump:chapters>
</dump:dump>`;
    const customText = ['Short Text', 'S1', '', 'System environment', 'ENV', '', 'Call Stack', 'Frame 1'].join('\n');
    mockDumpDetail(customXml, customText);

    const result = await callDumpDetail();
    expect(result.isError).toBeUndefined();
    const parsed = JSON.parse(result.content[0]!.text);
    expect(parsed.selectedSectionIds).toEqual(['custom_intro', 'custom_stack']);
  });

  it('joins backslash-wrapped lines for kap8, kap11, and kap13 even with non-English titles', () => {
    const detail = parseDumpDetail(ZH_DUMP_XML, ZH_DUMP_TEXT, 'DUMP_ID');

    expect(detail.sections.kap8).toContain('lv_val = call_long_method(iv_param = 1 ).');
    expect(detail.sections.kap8).not.toContain('(\\\n');
    expect(detail.sections.kap11).toContain('1 METHOD ZCL_DEMO=>RUNLINE 42');
    expect(detail.sections.kap11).not.toContain('RUN\\\n');
    expect(detail.sections.kap13).toContain('dw.sap+0x123frame_tail');
    expect(detail.sections.kap13).not.toContain('0x123\\\n');
    // Prose chapters such as kap3 are not unwrapped.
    expect(detail.sections.kap3).toContain('keep\\\n  literal backslash');
  });

  it('selects localized feed-summary sections by title when requested (SAP_BASIS 7.50 fallback)', async () => {
    const zhFeed = `<?xml version="1.0" encoding="utf-8"?>
<atom:feed xmlns:atom="http://www.w3.org/2005/Atom">
  <atom:entry>
    <atom:id>/sap/bc/adt/vit/runtime/dumps/20261024092105host_SYS_00%20DEV%20001%201</atom:id>
    <atom:category term="COMPUTE_INT_ZERODIVIDE" label="运行时错误"/>
    <atom:category term="ZDEMO" label="程序"/>
    <atom:published>2026-10-24T09:21:05Z</atom:published>
    <atom:summary type="html">&lt;h4 id="WHATHAPPENED"&gt;发生了什么？&lt;/h4&gt;除以零&lt;h4 id="ERROR"&gt;错误分析&lt;/h4&gt;分母为零</atom:summary>
  </atom:entry>
</atom:feed>`;
    const dumpId = '20261024092105host_SYS_00%20DEV%20001%201';
    mockFetch.mockImplementation((url: string | URL) => {
      const path = new URL(String(url)).pathname;
      if (path.startsWith('/sap/bc/adt/runtime/dump/')) return Promise.resolve(mockResponse(404, 'not found'));
      return Promise.resolve(mockResponse(200, zhFeed));
    });

    const defaultResult = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPDiagnose', {
      action: 'dumps',
      id: dumpId,
    });
    expect(defaultResult.isError).toBeUndefined();
    const defaultParsed = JSON.parse(defaultResult.content[0]!.text);
    expect(defaultParsed.origin).toBe('feed-summary');
    expect(defaultParsed.selectedSectionIds).toEqual(['WHATHAPPENED', 'ERROR']);

    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPDiagnose', {
      action: 'dumps',
      id: dumpId,
      sections: ['错误分析'],
    });
    expect(result.isError).toBeUndefined();
    const parsed = JSON.parse(result.content[0]!.text);
    expect(parsed.origin).toBe('feed-summary');
    expect(parsed.selectedSectionIds).toEqual(['ERROR']);
    expect(parsed.sections.ERROR).toContain('分母为零');
  });
});
