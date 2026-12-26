import { act, api, fold, h, setup, toast } from './lib.js';

export async function render(el) {
  const { ai } = setup;
  const key = h('input', { type: 'password', autocomplete: 'off', spellcheck: false, placeholder: 'gsk_…', 'aria-label': 'AI key' });
  const save = (value) => act(async () => { await api('PUT', '/api/settings/ai', { key: value() }); Object.assign(setup, await api('GET', '/api/setup')); toast(setup.ai.ready ? 'The key works. AI is on.' : 'The key is removed.'); el.replaceChildren(); render(el); });
  el.append(h('div.stack', { style: { 'max-width': '760px' } }, h('h1', 'Settings'),
    fold('se-ai', 'AI', { open: true, hint: ai.ready ? 'on' : 'off' },
      h('p', ai.ready ? 'AI is on. Pixvids can find moments, write transcripts and make montages.' : 'Finding moments, transcripts and montages need a key from Groq, the AI service Pixvids uses. Everything else works without one.'),
      ai.managed ? h('p.small.muted', 'The key is set outside the app, so it can\'t be changed here.') : [
        ai.ready ? null : h('ol.small', { style: { 'padding-left': '22px' } }, h('li', 'Sign up at ', h('a', { href: 'https://console.groq.com/keys', target: '_blank', rel: 'noreferrer' }, 'console.groq.com/keys'), '. It has a free plan.'), h('li', 'Make a key and copy it.'), h('li', 'Paste it here.')),
        h('label', ai.ready ? 'Replace the key' : 'Your key', key),
        h('div.row', h('button.btn.go', { onclick: save(() => { if (!key.value.trim()) throw new Error('Paste a key first.'); return key.value; }) }, 'Check and save'), ai.ready ? h('button.btn.warn', { onclick: save(() => '') }, 'Remove the key') : null),
        h('p.small.muted', 'It is kept on this device, in Pixvids\' own folder, and only ever sent to Groq. Don\'t share it.')]),
    fold('se-privacy', 'What leaves this device', {}, h('p.small', 'When you ask for an analysis or a montage, the sound of your video and some still frames go to Groq. Your videos themselves, your music, your clips and what Pixvids learns about you stay here.')),
    fold('se-about', 'About', {}, h('p.small', 'Pixvids is part of the 128bit family.'), h('p.small.muted', 'Video work is done by FFmpeg with x264, under the GNU GPL version 2 or later. The letters are Press Start 2P, Jersey 15 and Inter, under the SIL Open Font License.'))));
}
