// Edit numeric Primary-corrector values inside the user's own PowerGrade (.drx), byte-exact
// everywhere else (CST / LUT / OFX / mixers / curves untouched). Uses the MIT grade-body-wire
// helpers from samuelgursky/davinci-resolve-mcp.
const W = require('./vendor/drx-codec/grade-body-wire.js');
const { decodeProtobuf, encodeProtobuf } = require('./vendor/drp-format/protobuf-wire.js');

const isNode = nodeId => fields => fields.some(f => f.field === 1 && f.wire === 0 && Number(f.value) === nodeId);

/**
 * @param {string} xml - .drx content
 * @param {Array<{nodeId:number, values:Object<string, number>}>} edits - param id -> float
 * @returns {string} patched .drx content
 */
function patchDRX(xml, edits) {
  let raw = W.decodeBody(W.bodyHexOf(xml));
  if (!encodeProtobuf(decodeProtobuf(raw)).equals(raw)) throw new Error('PowerGrade body does not round-trip; refusing to edit');
  for (const { nodeId, values } of edits) {
    const want = new Map(Object.entries(values).map(([k, v]) => [BigInt(k), v]));
    if (!want.size) continue;
    raw = W.editAt(raw, [1, { field: 7, where: isNode(nodeId) }, 9, { field: 1, where: W.hasF1(1) }], corr => {
      const f6s = corr.filter(f => f.field === 6);
      if (f6s.length !== 1) throw new Error(`node ${nodeId}: Primary corrector is keyframed; not editing`);
      const block = decodeProtobuf(f6s[0].value);
      const f2 = block.find(f => f.field === 2);
      const inner = decodeProtobuf(f2.value);
      const done = new Set();
      const newInner = inner.map(f => {
        if (f.field !== 3) return f;
        const pf = decodeProtobuf(f.value);
        const id = pf.find(x => x.field === 1).value;
        if (!want.has(id)) return f;
        const vf = pf.find(x => x.field === 2);
        const v = vf && decodeProtobuf(vf.value);
        if (!v || v.length !== 1 || v[0].field !== 1 || v[0].wire !== 5) throw new Error(`node ${nodeId}: param ${id} is not a plain float`);
        done.add(id);
        const val = encodeProtobuf([{ field: 1, wire: 5, value: W.float32(want.get(id)) }]);
        return { field: 3, wire: 2, value: encodeProtobuf(pf.map(x => (x.field === 2 ? { field: 2, wire: 2, value: val } : x))) };
      });
      for (const id of want.keys()) if (!done.has(id)) throw new Error(`node ${nodeId}: param ${id} not present`);
      f2.value = encodeProtobuf(newInner);
      f6s[0].value = encodeProtobuf(block);
    });
  }
  return W.withBodyHex(xml, W.encodeBody(raw));
}

module.exports = { patchDRX };
