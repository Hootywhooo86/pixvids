import { act, api, fold, h, replace, setup, toast } from './lib.js';

export async function render(el) {
  const { ai } = setup;
  const key = h('input', { type: 'password', autocomplete: 'off', spellcheck: false, placeholder: 'gsk_…', 'aria-label': 'AI key' });
  const save = (value) => act(async () => { await api('PUT', '/api/settings/ai', { key: value() }); Object.assign(setup, await api('GET', '/api/setup')); toast(setup.ai.ready ? 'The key works. AI is on.' : 'The key is removed.'); el.replaceChildren(); render(el); });
  const upBody = h('div.stack.tight', h('p.muted', 'Loading…')), upHint = h('span');
  function drawUpdates(u) {
    upHint.textContent = u.newer ? `${u.newer.version} is here` : u.on ? 'on' : 'off';
    replace(upBody, h('p', `You have Pixvids ${u.version}.`),
      u.newer ? h('div.row', h('a.btn.go', { href: u.newer.url, target: '_blank', rel: 'noreferrer' }, `Get ${u.newer.version}`), h('span.small.muted', 'Install it over this one. Your videos and clips stay.')) : h('p.small.muted', u.failed ? "GitHub can't be reached right now, so this may not be the latest." : u.checkedAt ? `No newer version was found on ${new Date(u.checkedAt).toLocaleString()}.` : 'Not looked yet.'),
      h('label.check', h('input', { type: 'checkbox', checked: u.on, onchange: act(async (e) => drawUpdates(await api('PUT', '/api/updates', { on: e.target.checked }))) }), 'Look for a new version once a day'),
      h('div.row', h('button.btn', { onclick: act(async () => { const now = await api('GET', '/api/updates?now=1'); drawUpdates(now); toast(now.failed ? "GitHub can't be reached right now." : now.newer ? `Pixvids ${now.newer.version} is here.` : 'You have the latest version.'); }) }, 'Look now')));
  }
  if (setup.auth === 'local') api('GET', '/api/updates').then(drawUpdates, (e) => replace(upBody, h('p.bad', e.message)));
  el.append(h('div.stack', { style: { 'max-width': '760px' } }, h('h1', 'Settings'),
    fold('se-ai', 'AI', { open: true, hint: ai.ready ? 'on' : 'off' },
      h('p', ai.ready ? 'AI is on. Pixvids can find moments, write transcripts and make montages.' : 'Finding moments, transcripts and montages need a key from Groq, the AI service Pixvids uses. Everything else works without one.'),
      ai.managed ? h('p.small.muted', 'The key is set outside the app, so it can\'t be changed here.') : [
        ai.ready ? null : h('ol.small', { style: { 'padding-left': '22px' } }, h('li', 'Sign up at ', h('a', { href: 'https://console.groq.com/keys', target: '_blank', rel: 'noreferrer' }, 'console.groq.com/keys'), '. It has a free plan.'), h('li', 'Make a key and copy it.'), h('li', 'Paste it here.')),
        h('label', ai.ready ? 'Replace the key' : 'Your key', key),
        h('div.row', h('button.btn.go', { onclick: save(() => { if (!key.value.trim()) throw new Error('Paste a key first.'); return key.value; }) }, 'Check and save'), ai.ready ? h('button.btn.warn', { onclick: save(() => '') }, 'Remove the key') : null),
        h('p.small.muted', 'It is kept on this device, in Pixvids\' own folder, and only ever sent to Groq. Don\'t share it.')]),
    setup.auth === 'local' ? fold('se-updates', 'Updates', { hint: upHint }, upBody) : null,
    fold('se-privacy', 'What leaves this device', {}, h('p.small', 'When you ask for an analysis or a montage, the sound of your video and some still frames go to Groq. Your videos themselves, your music, your clips and what Pixvids learns about you stay here.'),
      h('p.small', 'Finding faces to follow the speaker, and hearing laughter, applause and music, happens on this device. It looks for where a face is, never whose it is.'),
      setup.auth === 'local' ? h('p.small', 'Once a day Pixvids asks GitHub whether there is a new version. Nothing about you or your videos is sent. You can turn that off under Updates.') : null),
    fold('se-about', 'About', {}, h('p.small', 'Pixvids is part of the 128bit family.'), h('p.small.muted', 'Video work is done by FFmpeg with x264, under the GNU GPL version 2 or later. The letters are Press Start 2P, Jersey 15 and Inter, under the SIL Open Font License. Faces are found with YuNet by Shiqi Yu (MIT) and sounds with YAMNet by Google (Apache 2.0), run by ONNX Runtime (MIT).'))));
}
