import { describe, expect, it } from 'vitest';
import {
  ConnectionKindSchema,
  DEFAULT_MODELS,
  GogMarkSchema,
  type ProviderId,
} from '../../domain';
import { createPluginRegistry } from '../registry';
import { createDefaultConnectorRegistry } from '../connectors';
import { createDefaultProviderRegistry } from '../providers';
import { composeSystemPrompt, createDefaultToolRegistry } from '../tools';
import { defaultMarkRegistry } from '../../viz/gog/markRegistry';
import { defaultTransformRegistry } from '../../viz/gog/transforms';

describe('Plugin-kontrakt och register', () => {
  it('skyddar mot dubbelregistrering och kastar tydligt fel vid saknat plugin', () => {
    const registry = createPluginRegistry<string, { id: string }>('test');
    registry.register('alpha', { id: 'alpha' });

    expect(() => registry.register('alpha', { id: 'dup' })).toThrow(/redan registrerad/i);
    expect(() => registry.require('missing')).toThrow(/okänd plugin "missing"/i);
    expect(registry.keys()).toEqual(['alpha']);
  });

  it('registrerar en connector-plugin för varje ConnectionKind i domänen', () => {
    const registry = createDefaultConnectorRegistry();
    for (const kind of ConnectionKindSchema.options) {
      const plugin = registry.require(kind);
      expect(plugin.kind).toBe(kind);
      expect(plugin.label.trim().length).toBeGreaterThan(0);
      expect(plugin.promptGuide.trim().length).toBeGreaterThan(0);
      expect(typeof plugin.load).toBe('function');
    }
  });

  it('registrerar en provider-plugin för varje LLM-leverantör i domänen', () => {
    const registry = createDefaultProviderRegistry();
    for (const id of Object.keys(DEFAULT_MODELS) as ProviderId[]) {
      const plugin = registry.require(id);
      expect(plugin.id).toBe(id);
      expect(plugin.label.trim().length).toBeGreaterThan(0);
      expect(plugin.defaultModel.trim().length).toBeGreaterThan(0);
      expect(typeof plugin.createModel).toBe('function');
      expect(typeof plugin.buildProviderOptions).toBe('function');
      expect(typeof plugin.headers).toBe('function');
    }
  });

  it('registrerar alla agentverktyg med unika namn, giltiga Zod-scheman och dynamisk systemprompt', () => {
    const tools = createDefaultToolRegistry();
    const connectors = createDefaultConnectorRegistry();
    const list = tools.list();

    expect(list.length).toBeGreaterThanOrEqual(10);
    const seen = new Set<string>();
    for (const plugin of list) {
      expect(seen.has(plugin.name)).toBe(false);
      seen.add(plugin.name);
      expect(plugin.description.trim().length).toBeGreaterThan(10);
      expect(typeof plugin.parameters.safeParse).toBe('function');
      expect(typeof plugin.execute).toBe('function');
    }

    const prompt = composeSystemPrompt({
      nowIso: '2026-05-01T10:00:00Z',
      localTz: 'Europe/Stockholm',
      viewLines: ['Aktiv vy: "Översikt"'],
      toolRegistry: tools,
      connectorRegistry: connectors,
    });

    expect(prompt).toContain('2026-05-01T10:00:00Z');
    expect(prompt).toContain('Europe/Stockholm');
    expect(prompt).toContain('Aktiv vy: "Översikt"');
    for (const connector of connectors.list()) {
      expect(prompt).toContain(connector.promptGuide);
    }
    for (const tool of list) {
      for (const rule of tool.promptRules ?? []) {
        expect(prompt).toContain(rule);
      }
    }
  });

  it('registrerar en GoG-mark-plugin för varje mark i GogMarkSchema', () => {
    for (const mark of GogMarkSchema.options) {
      const plugin = defaultMarkRegistry.require(mark);
      expect(plugin.mark).toBe(mark);
      expect(typeof plugin.render).toBe('function');
    }
    expect(defaultMarkRegistry.require('errorbar').isRange).toBe(true);
    expect(defaultMarkRegistry.require('band').isRange).toBe(true);
    expect(defaultMarkRegistry.require('heatmap').isHeatmap).toBe(true);
    expect(defaultMarkRegistry.require('text').isText).toBe(true);
  });

  it('registrerar inbyggda GoG-transforms (response och trend)', () => {
    expect(defaultTransformRegistry.has('response')).toBe(true);
    expect(defaultTransformRegistry.has('trend')).toBe(true);
    expect(typeof defaultTransformRegistry.require('response').buildPoints).toBe('function');
    expect(typeof defaultTransformRegistry.require('trend').buildPoints).toBe('function');
  });
});
