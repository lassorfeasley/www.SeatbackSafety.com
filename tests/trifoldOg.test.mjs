import assert from 'node:assert/strict';
import test from 'node:test';
import { foldedOgLayout, trifoldSecondPanel } from '../src/lib/trifoldOg.ts';
import { folderPreset, matchesFolder } from '../src/components/Wizard/foldPresets.ts';

const card = { ...folderPreset, panel_count: 3, is_booklet: false, displayUrls: {},
  panels: [105,114,84].map((width_px, panel_index) => ({id: String(panel_index), side:'front', panel_index,
    width_px, height_px:200, thumbnail_url:'image'})) };

test('folder opens C2 then C1 with the middle spine and front 3 cover', () => {
  assert.deepEqual(folderPreset.cover, {spreadIndex:2,side:'front'});
  assert.equal(folderPreset.pivotIndex,1);
  assert.deepEqual(folderPreset.creases.map(c=>[c.fold_direction,c.unfold_sequence]),
    [['forward',1],['forward',0],['backward',1],['backward',0]]);
  assert.equal(matchesFolder(card),true);
  assert.equal(matchesFolder({...card,cover:{side:'front',spreadIndex:0}}),false);
});

test('closed folder reveals just the width difference on the right at any scan resolution', () => {
  const result = trifoldSecondPanel(card);
  assert.equal(result.panelId,'0');
  const g = foldedOgLayout(84/200,105/200,result.offsetX);
  assert.ok(Math.abs(g.width / g.height - 114/200)<1e-9);
  assert.ok(Math.abs((g.secondX+g.secondW-g.coverX-g.coverW)/g.height - 30/200)<1e-9);
  assert.deepEqual(trifoldSecondPanel({...card, panels: card.panels.map(p=>({...p,width_px:p.width_px*2,height_px:400}))}), result);
});

test('mirrors the visible strip for the reverse and skips ambiguous layouts', () => {
  const flipped = {...card, cover:{...card.cover,side:'back'}, panels:card.panels.map(p=>({...p,side:'back'})),
    creases:card.creases.map(c=>({...c,side:c.side==='front'?'back':'front'}))};
  assert.equal(trifoldSecondPanel(flipped).offsetX,-trifoldSecondPanel(card).offsetX);
  for(const changes of [{is_booklet:true},{creases:[]},{pivotIndex:2},{panel_count:4},
    {panels:card.panels.map(p=>({...p,width_px:110}))},{panels:card.panels.slice(1)}])
    assert.equal(trifoldSecondPanel({...card,...changes}), undefined);
});
