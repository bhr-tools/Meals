// Shopping: the ingredients of the validated recipes, by aisle. Each line
// says which recipes need it, and how many planned meals.

import { h, icon } from '../dom.js';
import { api, engine } from '../api.js';
import { openModal, openMenu, confirmDialog, promptDialog } from '/kit/js/overlay.js';
import { sortable } from '/kit/js/drag.js';

export function shoppingView(app) {
  let addInput = null;
  const items = () => app.state.shopping.groups.flatMap((g) => g.items.map((item) => ({ item, group: g })));
  const find = (key) => items().find((x) => x.item.key === key);

  /**
   * Ticks an item at once, then tells the server; a failure reloads the truth.
   * u unticks it again (no toast: tapping the line does the same).
   */
  async function toggle(key) {
    const found = find(key);
    if (!found) return;
    const { item, group } = found;
    const { name } = item;
    const checked = !item.checked;
    item.checked = checked;
    const s = app.state.shopping;
    s.remaining += checked ? -1 : 1;
    group.items.sort((a, b) => (a.checked - b.checked) || (a.key < b.key ? -1 : 1));
    app.render();
    app.select(key);
    const ok = await app.undoable(`${checked ? 'Ticked' : 'Unticked'} ${name}`,
      () => api.shopping.check(name, checked), () => api.shopping.check(name, !checked), { quiet: true });
    if (!ok) await app.refresh();
  }

  async function addItem(name) {
    if (!name.trim()) return;
    if (await app.run(() => api.shopping.addExtra(name))) await app.refresh();
  }

  function removeExtra(key) {
    const item = find(key)?.item;
    if (!item?.extra_id) return;
    app.undoable(`Removed ${item.name}`, () => api.shopping.removeExtra(item.extra_id), async () => {
      await api.shopping.addExtra(item.name);
      if (item.checked) await api.shopping.check(item.name, true);
    });
  }

  async function changeAisle(key, anchor) {
    const found = find(key);
    if (!found) return;
    await app.run(() => app.loadAisles());
    const { name } = found.item;
    // The choice made before ('' = automatic), to put back on u.
    const was = engine.state.overrides[found.item.key] || '';
    const set = (aisleId, label) => app.undoable(label, () => api.shopping.setAisle(name, aisleId), () => api.shopping.setAisle(name, was));
    const choices = app.state.aisles.map((a) => ({
      label: a.name,
      selected: a.id === found.group.aisle_id,
      run: () => set(a.id, `${name} moved to ${a.name}`),
    }));
    openMenu(anchor, [
      ...choices,
      'separator',
      { label: 'Automatic (forget my choice)', run: () => set('', `${name} back to its automatic aisle`) },
    ], { title: `Aisle for ${name}` });
  }

  async function finish() {
    const s = app.state.shopping;
    if (!s.total) return;
    const message = s.remaining
      ? `${s.remaining} ${s.remaining === 1 ? 'item is' : 'items are'} not ticked yet. This empties the list; your plan stays as it is.`
      : 'This empties the list; your plan stays as it is.';
    if (!(await confirmDialog('Finish shopping?', message, { okText: 'Finish', danger: false }))) return;
    // What Done clears, to put it back on u: the listed meals, the items
    // added by hand and the ticks.
    const { slots, extras } = engine.state;
    const listed = Object.values(slots).filter((x) => x.status === 'listed' && x.recipe_id);
    const added = Object.values(extras).map((x) => x.name);
    const ticked = items().filter((x) => x.item.checked).map((x) => x.item.name);
    app.undoable('Shopping finished', () => api.shopping.done(), async () => {
      for (const x of listed) await api.plan.setRecipe(x.date, x.meal, x.recipe_id, 'listed');
      for (const name of added) await api.shopping.addExtra(name);
      for (const name of ticked) await api.shopping.check(name, true);
    });
  }

  // Aisles in store order: dragged by the grip on the left (at once on a
  // phone, no long press), renamed with a tap on the name. A new order can
  // be undone like the rest.
  async function manageAisles() {
    await app.run(() => app.loadAisles());
    const list = h('div', { class: 'aisle-list' });
    const reload = async () => {
      await app.run(() => app.loadAisles());
      await app.refresh();
      draw();
    };
    const reorder = async (ids) => {
      await api.aisles.reorder(ids);
      await app.loadAisles();
      draw();
    };
    sortable(list, {
      handle: '.drag-handle',
      label: (r) => r.querySelector('.aisle-name').textContent,
      onMove: ({ key, index }) => {
        const before = app.state.aisles.map((a) => a.id);
        const ids = before.filter((id) => id !== key);
        ids.splice(index, 0, key);
        if (ids.join() === before.join()) return;
        // Shown at once; the server follows.
        const byId = new Map(app.state.aisles.map((a) => [a.id, a]));
        app.state.aisles = ids.map((id) => byId.get(id));
        draw();
        app.undoable('Aisles reordered', () => reorder(ids), () => reorder(before));
      },
    });
    // The dialog redraws after a change or its undo (the Undo toast works while it is open).
    const after = async () => {
      await app.run(() => app.loadAisles());
      draw();
    };
    const rename = async (a) => {
      const name = await promptDialog('Rename aisle', { value: a.name });
      if (!name || name === a.name) return;
      const was = a.name;
      app.undoable(`Aisle renamed to “${name}”`, () => api.aisles.rename(a.id, name), () => api.aisles.rename(a.id, was), { after });
    };
    const remove = async (a) => {
      if (a.key) {
        // A built-in aisle keeps its automatic matching only while it exists:
        // recreating it would not give that back, so this one is not undoable.
        const ok = await confirmDialog('Delete aisle', `“${a.name}” is a built-in aisle. This cannot be undone: its ingredients will no longer be placed there automatically.`, { okText: 'Delete' });
        if (ok && await app.run(() => api.aisles.remove(a.id))) await reload();
        return;
      }
      // A custom aisle comes back with its place and the choices made into it.
      const order = app.state.aisles.map((x) => x.id);
      const chosen = Object.entries(engine.state.overrides).filter(([, id]) => id === a.id).map(([norm]) => norm);
      app.undoable(`Deleted aisle “${a.name}”`, () => api.aisles.remove(a.id), async () => {
        await api.aisles.create(a.name, a.id);
        await api.aisles.reorder(order);
        for (const norm of chosen) await api.shopping.setAisle(norm, a.id);
      }, { undone: `Restored aisle “${a.name}”`, after });
    };
    function draw() {
      list.replaceChildren(...app.state.aisles.map((a) => h('div', { class: 'aisle-row', dataset: { key: a.id } },
        h('span', { class: 'drag-handle', title: 'Drag to reorder' }, icon('grip')),
        h('button', { type: 'button', class: 'aisle-name', title: 'Rename', onclick: () => rename(a) }, a.name),
        a.key === 'other'
          ? h('span', { class: 'icon-button' })
          : h('button', { type: 'button', class: 'icon-button', title: 'Delete', onclick: () => remove(a) }, icon('trash')))));
    }
    draw();
    const modal = openModal({
      title: 'Aisles',
      className: 'aisles',
      body: [h('p', { class: 'dialog-message' }, 'Drag them into the order of your store. Unknown ingredients go to Other; use “Change aisle” on an item to correct it once.'), list],
      footer: [
        h('button', { type: 'button', class: 'button', onclick: () => modal.close() }, 'Done'),
        h('button', { type: 'button', class: 'button primary', onclick: async () => {
          const name = await promptDialog('New aisle', { okText: 'Add' });
          if (name) app.undoable(`Aisle “${name}” added`, () => api.aisles.create(name), (created) => api.aisles.remove(created.id), { after });
        } }, icon('plus'), 'Add aisle'),
      ],
    });
  }

  function row({ item }) {
    const refs = item.recipes.map((r) => h('span', { class: 'ref' }, r.title, ' ', h('b', {}, `×${r.count}`)));
    if (item.extra_id) refs.push(h('span', { class: 'ref hand' }, 'added by hand'));
    const more = h('button', { type: 'button', class: 'icon-button row-more', title: 'More', onclick: (e) => {
      e.stopPropagation();
      app.select(item.key);
      const anchor = e.currentTarget;
      openMenu(anchor, [
        { label: 'Change aisle', icon: 'list', run: () => changeAisle(item.key, anchor) },
        item.extra_id ? { label: 'Remove', icon: 'trash', danger: true, run: () => removeExtra(item.key) } : null,
      ].filter(Boolean), { title: item.name });
    } }, icon('more'));
    return {
      key: item.key,
      el: h('div', { class: ['row', 'item', item.checked && 'checked'], onclick: () => { app.select(item.key); toggle(item.key); } },
        h('span', { class: 'check' }, icon('check')),
        h('div', { class: 'row-main' },
          h('div', { class: 'row-title item-name' }, item.name),
          refs.length ? h('div', { class: 'refs' }, refs) : null),
        more),
    };
  }

  return {
    title: 'Shopping',
    subtitle: () => (app.state.shopping.total ? `${app.state.shopping.remaining} left` : ''),
    hints: [[['Space'], 'tick'], [['m'], 'aisle'], [['a'], 'add'], [['A'], 'aisles'], [['D'], 'finish']],

    actions() {
      return [
        h('button', { type: 'button', class: 'button', onclick: manageAisles }, icon('list'), 'Aisles'),
        app.state.shopping.total ? h('button', { type: 'button', class: 'button primary', onclick: finish }, 'Done') : null,
      ].filter(Boolean);
    },

    render() {
      const rows = [];
      addInput = h('input', { type: 'text', class: 'input', maxLength: 100, placeholder: 'Add an item…', autocomplete: 'off', enterKeyHint: 'done' });
      addInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          const name = addInput.value;
          addInput.value = '';
          addItem(name);
        }
      });
      const el = h('div', {}, h('div', { class: 'add-item' }, addInput));
      const { groups, total } = app.state.shopping;
      if (!total) {
        el.append(h('div', { class: 'empty-list' }, 'Nothing to buy. Validate planned recipes in Plan, or add an item above.'));
      }
      for (const g of groups) {
        const left = g.items.filter((i) => !i.checked).length;
        el.append(h('section', { class: 'group' },
          h('div', { class: 'group-header' }, h('span', { class: 'group-title' }, g.aisle), h('span', { class: 'group-count' }, `${left} / ${g.items.length}`)),
          g.items.map((item) => {
            const r = row({ item });
            rows.push(r);
            return r.el;
          })));
      }
      return { el, rows };
    },

    keys(row) {
      const on = (fn) => () => row && fn(row);
      return [
        { keys: [' ', 'Enter', 'x'], label: 'Tick / untick', run: on((r) => toggle(r.key)) },
        { keys: ['m'], label: 'Change aisle', run: on((r) => changeAisle(r.key, r.el)) },
        { keys: ['d'], label: 'Remove a hand-written item', run: on((r) => removeExtra(r.key)) },
        { keys: ['a'], label: 'Add an item', run: () => addInput?.focus() },
        { keys: ['A'], label: 'Aisles', run: manageAisles },
        { keys: ['D'], label: 'Finish shopping', run: finish },
      ];
    },
  };
}
