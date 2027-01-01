import { describe, expect, it, vi } from 'vitest';
import { elementFullName, getElementInfo } from '../../../src/adt/element-info.js';
import type { AdtHttpClient } from '../../../src/adt/http.js';
import { unrestrictedSafetyConfig } from '../../../src/adt/safety.js';

// Shape recorded by sapcli on SAP_BASIS 816 for \TY:CL_ABAP_TYPEDESCR\ME:DESCRIBE_BY_NAME, shortened.
const METHOD = `<?xml version="1.0" encoding="utf-8"?>
<abapsource:elementInfo xmlns:abapsource="http://www.sap.com/adt/abapsource" xmlns:adtcore="http://www.sap.com/adt/core" adtcore:type="CLAS/OM" adtcore:name="DESCRIBE_BY_NAME">
  <abapsource:properties>
    <abapsource:entry abapsource:key="level">static</abapsource:entry>
    <abapsource:entry abapsource:key="visibility">public</abapsource:entry>
  </abapsource:properties>
  <abapsource:documentation abapsource:rel="shorttext" abapsource:type="text/plain">Description of the type</abapsource:documentation>
  <abapsource:documentation abapsource:rel="abapdoc" abapsource:type="text/html">&lt;p class=&quot;shorttext synchronized&quot;&gt;Description of the type&lt;/p&gt; Released &amp;amp; local</abapsource:documentation>
  <atom:link xmlns:atom="http://www.w3.org/2005/Atom" href="/sap/bc/adt/navigation/target?fullname=x" rel="http://www.sap.com/adt/relations/navigation"/>
  <abapsource:elementInfo adtcore:type="CLAS/OOP" adtcore:name="P_NAME">
    <abapsource:properties>
      <abapsource:entry abapsource:key="paramType">importing</abapsource:entry>
      <abapsource:entry abapsource:key="abapType">TYPE ANY</abapsource:entry>
    </abapsource:properties>
  </abapsource:elementInfo>
</abapsource:elementInfo>`;

function httpAnswering(body: string) {
  const post = vi.fn().mockResolvedValue({ statusCode: 200, headers: {}, body });
  return { post, http: { post } as unknown as AdtHttpClient };
}

describe('elementFullName', () => {
  it.each([
    ['', 'zcl_order', '\\TY:ZCL_ORDER'],
    ['CLAS', 'ZCL_ORDER=>create', '\\TY:ZCL_ORDER\\ME:CREATE'],
    ['CLAS', 'CL_MESSAGE=>IF_MESSAGE~GET_TEXT', '\\TY:CL_MESSAGE\\IN:IF_MESSAGE\\ME:GET_TEXT'],
    ['CLAS', '/DMO/CL_FLIGHT_LEGACY=>CREATE_TRAVEL', '\\TY:/DMO/CL_FLIGHT_LEGACY\\ME:CREATE_TRAVEL'],
    ['FUNC', 'RFC_READ_TABLE', '\\FU:RFC_READ_TABLE'],
    ['FUGR/FF', 'RFC_READ_TABLE', '\\FU:RFC_READ_TABLE'],
    ['DOMA', 'XFELD', '\\DO:XFELD'],
  ])('%s %s', (type, name, expected) => {
    expect(elementFullName(type, name)).toBe(expected);
  });

  it.each([
    ['', 'ZCL_A=>B=>C'],
    ['', 'ZCL_A=>'],
    ['', 'ZCL A'],
    ['', '\\TY:ZCL_A'],
    ['FUNC', 'Z_A=>B'],
    ['DDLS', 'ZDEMO_VIEW'],
  ])('refuses %s %s', (type, name) => {
    expect(() => elementFullName(type, name)).toThrow();
  });
});

describe('getElementInfo', () => {
  it('returns a signature by name', async () => {
    const { http, post } = httpAnswering(METHOD);
    const info = await getElementInfo(http, unrestrictedSafetyConfig(), { fullName: '\\TY:A\\ME:B' });
    expect(info).toEqual({
      type: 'CLAS/OM',
      name: 'DESCRIBE_BY_NAME',
      documentation: 'Description of the type Released & local',
      properties: { level: 'static', visibility: 'public' },
      elements: [{ type: 'CLAS/OOP', name: 'P_NAME', properties: { paramType: 'importing', abapType: 'TYPE ANY' } }],
    });
    expect(post).toHaveBeenCalledWith(
      '/sap/bc/adt/abapsource/codecompletion/elementinfo?fullname=%5CTY%3AA%5CME%3AB',
      '',
      'text/plain',
      { Accept: 'application/vnd.sap.adt.elementinfo+xml' },
    );
  });

  it('posts the source for a cursor', async () => {
    const { http, post } = httpAnswering(METHOD);
    await getElementInfo(http, unrestrictedSafetyConfig(), {
      uri: '/x/source/main#old',
      line: 2,
      column: 5,
      source: 'S',
    });
    expect(post.mock.calls[0]?.[0]).toContain('?uri=%2Fx%2Fsource%2Fmain%23start%3D2%2C5');
    expect(post.mock.calls[0]?.[1]).toBe('S');
  });

  it.each([
    ['an empty body', ''],
    [
      'an element without type and name',
      '<abapsource:elementInfo xmlns:abapsource="http://www.sap.com/adt/abapsource"/>',
    ],
  ])('is null for %s', async (_label, body) => {
    await expect(
      getElementInfo(httpAnswering(body).http, unrestrictedSafetyConfig(), { fullName: 'x' }),
    ).resolves.toBeNull();
  });
});
