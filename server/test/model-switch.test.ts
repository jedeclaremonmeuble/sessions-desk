import { describe, expect, it } from 'vitest';
import { modelIdFromName, modelSwitch } from '../src/model-switch.ts';

const userLine = (stdout: string, extra = '') =>
  `{"parentUuid":"a","isSidechain":false${extra},"type":"user","message":{"role":"user","content":"<local-command-stdout>${stdout}</local-command-stdout>"},"uuid":"b"}`;

describe('changement de modèle par /model', () => {
  it('traduit le nom affiché en identifiant', () => {
    expect(modelIdFromName('Opus 5.5')).toBe('claude-opus-5-5');
    expect(modelIdFromName('Fable 5.2 (1M context)')).toBe('claude-fable-5-2[1m]');
    expect(modelIdFromName('claude-opus-5-5')).toBe('claude-opus-5-5');
    expect(modelIdFromName('Default (recommended)')).toBeNull();
  });

  it('lit la sortie de /model, pour cette session ou par défaut', () => {
    expect(modelSwitch(userLine('Set model to `Opus 5.5` for this session only'))).toBe('claude-opus-5-5');
    expect(modelSwitch(userLine('Set model to `Fable 5.2` and saved as your default for new sessions'))).toBe('claude-fable-5-2');
    expect(modelSwitch(userLine('Kept model as `Haiku 5.5`'))).toBe('claude-haiku-5-5');
    expect(modelSwitch(userLine('Set model to `claude-opus-5-5`'))).toBe('claude-opus-5-5');
    expect(modelSwitch(userLine('Set model to \\u001b[1mSonnet 5.5\\u001b[22m'))).toBe('claude-sonnet-5-5');
  });

  it('ignore une sous-tâche, une autre sortie et une citation dans un résultat d\'outil', () => {
    expect(modelSwitch(userLine('Set model to `Opus 5.5`', ',"isSidechain":true'))).toBeNull();
    expect(modelSwitch(userLine('Compacted'))).toBeNull();
    const cited = '{"parentUuid":"a","type":"user","message":{"content":[{"type":"tool_result","content":"x \\"content\\":\\"<local-command-stdout>Set model to `Opus 5.5`"}]}}';
    expect(modelSwitch(cited)).toBeNull();
    expect(modelSwitch('{"type":"api-request-blob","message":{"content":"<local-command-stdout>Set model to `Opus 5.5`"}}')).toBeNull();
  });
});
