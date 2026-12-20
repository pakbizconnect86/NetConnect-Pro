/* Internet packages: list, create, edit, delete */
let PLANS = [], USAGE = {};
const SAMPLE_PLANS = [
  ['Basic 10 Mbps', 10, 5, 1000, 'Light browsing and messaging'],
  ['Standard 20 Mbps', 20, 10, 1500, 'Streaming and small households'],
  ['Premium 30 Mbps', 30, 15, 2000, 'Families and remote work'],
  ['Ultra 50 Mbps', 50, 25, 3000, 'Heavy use and many devices']
];

async function loadPlans() {
  const [plans, custs] = await Promise.all([
    fetchAll(() => db.from('plans').select('*').order('monthly_price').order('id')),
    fetchAll(() => db.from('customers').select('plan_id').order('id'))
  ]);
  PLANS = plans; USAGE = {};
  custs.forEach(c => { if (c.plan_id) USAGE[c.plan_id] = (USAGE[c.plan_id] || 0) + 1; });
  renderPlans();
}

function renderPlans() {
  const q = $('#q').value.trim().toLowerCase(), s = $('#fStatus').value;
  const list = PLANS.filter(p => (!s || p.status === s) && (!q || p.name.toLowerCase().includes(q) || (p.description || '').toLowerCase().includes(q)));
  $('#rows').innerHTML = list.map(p => `<tr>
    <td><strong>${esc(p.name)}</strong>${p.description ? `<small>${esc(p.description)}</small>` : ''}</td>
    <td>${p.download_mbps} / ${p.upload_mbps} Mbps</td>
    <td class="num">${money(p.monthly_price)}</td>
    <td class="num">${USAGE[p.id] || 0}</td>
    <td>${badge(p.status)}</td>
    <td class="acts"><button class="icon-btn" data-act="edit" data-id="${p.id}" aria-label="Edit ${esc(p.name)}"><i data-lucide="pencil"></i></button>
    <button class="icon-btn del" data-act="delete" data-id="${p.id}" aria-label="Delete ${esc(p.name)}"><i data-lucide="trash-2"></i></button></td></tr>`).join('');
  const empty = $('#empty');
  empty.hidden = list.length > 0;
  empty.innerHTML = PLANS.length ? 'No packages match these filters.' : 'No packages yet. <a href="#" id="seedLink">Add the four sample packages</a> or use Add package.';
  const seed = $('#seedLink');
  if (seed) seed.onclick = async e => {
    e.preventDefault();
    const r = await run(() => must(db.from('plans').insert(SAMPLE_PLANS.map(([name, d, u, price, description]) => ({ name, download_mbps: d, upload_mbps: u, monthly_price: price, description, status: 'Active' }))).select('id')), 'Sample packages added');
    if (r.ok) run(loadPlans);
  };
  icons();
}

function planForm(p) {
  const f = (id, label, val, attrs = '', span = false) => `<div class="field${span ? ' span-2' : ''}"><label for="f_${id}">${label}</label><input id="f_${id}" class="input" value="${esc(val ?? '')}" ${attrs}><p class="err" data-for="f_${id}"></p></div>`;
  const b = openModal(p ? 'Edit package' : 'Add package', `<form id="planForm" novalidate><div class="form-grid">
    ${f('name', 'Package name', p && p.name, 'autocomplete="off"', true)}
    ${f('down', 'Download speed (Mbps)', p && p.download_mbps, 'type="number" min="1" step="1" inputmode="numeric"')}
    ${f('up', 'Upload speed (Mbps)', p && p.upload_mbps, 'type="number" min="1" step="1" inputmode="numeric"')}
    ${f('price', 'Monthly price (PKR)', p && p.monthly_price, 'type="number" min="0" step="1" inputmode="numeric"')}
    <div class="field"><label for="f_status">Status</label><select id="f_status" class="input"><option>Active</option><option>Inactive</option></select></div>
    <div class="field span-2"><label for="f_desc">Description</label><textarea id="f_desc" class="input">${esc(p ? p.description : '')}</textarea></div>
  </div><div class="actions"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn primary" type="submit">${p ? 'Save changes' : 'Add package'}</button></div></form>`);
  if (p) $('#f_status', b).value = p.status;
  $('#planForm', b).addEventListener('submit', async e => {
    e.preventDefault();
    const v = k => $('#f_' + k, b).value.trim(), errs = {};
    if (!v('name')) errs.f_name = 'Enter a package name.';
    if (!(Number(v('down')) >= 1)) errs.f_down = 'Enter a download speed of at least 1 Mbps.';
    if (!(Number(v('up')) >= 1)) errs.f_up = 'Enter an upload speed of at least 1 Mbps.';
    if (v('price') === '' || !(Number(v('price')) >= 0)) errs.f_price = 'Enter the monthly price.';
    if (!showErrors(b, errs)) return;
    const row = { name: v('name'), download_mbps: Math.round(Number(v('down'))), upload_mbps: Math.round(Number(v('up'))), monthly_price: Number(v('price')), description: v('desc') || null, status: $('#f_status', b).value };
    const r = await run(async () => {
      const { error } = p ? await db.from('plans').update(row).eq('id', p.id) : await db.from('plans').insert(row);
      if (error) { if (error.code === '23505') throw new Error('A package with this name already exists.'); throw error; }
    }, p ? 'Package updated' : 'Package added');
    if (r.ok) { closeModal(); run(loadPlans); }
  });
}

$('#q').addEventListener('input', debounce(renderPlans, 150));
$('#fStatus').addEventListener('change', renderPlans);
$('#addPlan').addEventListener('click', () => planForm(null));
$('#rows').addEventListener('click', async e => {
  const btn = e.target.closest('[data-act]'); if (!btn) return;
  const p = PLANS.find(x => x.id === btn.dataset.id); if (!p) return;
  if (btn.dataset.act === 'edit') return planForm(p);
  if (USAGE[p.id]) { toast(`${p.name} is used by ${USAGE[p.id]} customer(s). Set it to Inactive instead of deleting it.`, 'error'); return; }
  if (!await confirmDialog(`Delete the package “${p.name}”? This cannot be undone.`)) return;
  const r = await run(async () => { const { error } = await db.from('plans').delete().eq('id', p.id); if (error) throw error; }, 'Package deleted');
  if (r.ok) run(loadPlans);
});
bootPage('plans.html', 'Packages', loadPlans);
