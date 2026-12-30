// The desk snapshot and static allowlist use the same avatar IDs.
module.exports = (() => {
  'use strict';
  const birds = [
    ['01-toco-toucan', '巨嘴鸟', '#9CD716'],
    ['02-cardinal', '北美红雀', '#14D5B0'],
    ['03-blue-jay', '蓝松鸦', '#FF9420'],
    ['04-lovebird', '桃脸牡丹鹦鹉', '#9058FA'],
    ['05-flamingo', '大红鹳', '#25C9FD'],
    ['06-puffin', '北极海鹦', '#FF5D50'],
    ['07-cockatoo', '葵花凤头鹦鹉', '#385AFE'],
    ['08-mandarin-duck', '鸳鸯', '#FFCA13'],
    ['09-adelie-penguin', '阿德利企鹅', '#FF4B9B'],
    ['10-hoopoe', '戴胜', '#00D199']
  ].map(([id, name, color]) => ({id, name, color, src:'./assets/birds/'+id+'.svg'}));

  // Legacy avatar values belong to the picture, independently of the bot's ID.
  function resolve(id) {
    if (id === 'momo') id = '02-cardinal';
    return birds.find(b => b.id === id) || birds.find(b => b.id === '03-blue-jay');
  }
  function color(id, value) {
    return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
      ? value.toUpperCase() : resolve(id).color;
  }
  return {birds, resolve, color};
})();
