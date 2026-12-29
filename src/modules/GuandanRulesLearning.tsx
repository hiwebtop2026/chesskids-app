/**
 * 掼蛋规则学习
 * 经典掼蛋规则（两副牌四人两两组队，从2打起逐级升级，过A获胜）
 */
export function GuandanRulesLearning() {
  return (
    <div className="gd-rules module">
      <div className="module-header">
        <h2>🃏 掼蛋 · 规则学习</h2>
        <p>经典掼蛋玩法，四人两两组队，从 2 打起一路升级到 A 获胜！</p>
      </div>

      <div className="gd-rules-grid">
        <section className="gd-rules-card">
          <h3>🎯 游戏目标</h3>
          <p>四人参与，坐在对面的两人组成一队。共两副牌 108 张，每人 27 张。按出完牌的先后顺序产生头游、二游、三游、末游。率先出完的一方获得"头游"，全队按成绩升级，从 2 开始一直打到 A，打过 A 的一方获胜。</p>
        </section>

        <section className="gd-rules-card">
          <h3>⚖️ 牌的大小</h3>
          <p>大小：大王 &gt; 小王 &gt; <b>级牌</b> &gt; A &gt; K &gt; Q &gt; J &gt; 10 &gt; … &gt; 3 &gt; 2。</p>
          <p>打几，几就是<b>级牌</b>——比如打 2 时，所有 2 都比 A 大（但小于王）。级牌是全场最大的普通牌。</p>
        </section>

        <section className="gd-rules-card">
          <h3>🃏 牌型一览</h3>
          <ul className="gd-type-list">
            <li><b>单张 / 对子 / 三张</b>——最基础牌型；对小王 &gt; 对级牌，对大王 &gt; 对小王（大小王不可混搭成对）</li>
            <li><b>三带二</b>——三张同点数 + 两张任意</li>
            <li><b>顺子</b>——恰好 5 张连续点数（3 至 A，如 3-4-5-6-7；不含 2）</li>
            <li><b>连对</b>——3 对或以上连续对子（3 至 A；非打 2 时允许 2-3-4 连对，打 2 时 2 为级牌不可入连对）</li>
            <li><b>钢板</b>——2 至 4 组连续三张（3 至 A，不含 2）</li>
            <li><b>炸弹</b>——4 张或以上同点数（四炸、五炸…）；张数越大越强，同张数比点数</li>
            <li><b>同花顺</b>——同花色恰好 5 张连续（3 至 A）；可压 4/5 张炸弹，但 6 张及以上炸弹可压同花顺</li>
            <li><b>王炸</b>——四张王（两副大小王各两张），全场最大、不可被压</li>
          </ul>
        </section>

        <section className="gd-rules-card">
          <h3>🚀 升级规则</h3>
          <p>头游 + 队友二游（双下）：全队<b>升 3 级</b>；头游 + 三游：<b>升 2 级</b>；头游 + 末游：<b>升 1 级</b>。</p>
          <p>打 A 时必须头游 + 队友二游（双上）才算过 A 获胜；未过 A 留在 A 继续打，连续 3 把打 A 未过则退回 2 重新打。</p>
        </section>

        <section className="gd-rules-card">
          <h3>📮 进贡与还贡</h3>
          <p>每局结束，末游须向头游进贡一张手中最大的牌（红桃级牌/逢人配除外）；若双下（头游队包揽前两名），三游另向二游进贡一张最大牌。进贡方合计持有两张大王（双下时下游两家合计）可抗贡，免进贡也不还贡。未抗贡时，受贡方可自行选择一张 10 及以下的非变牌还贡（默认最小；全手牌均大于 10 则还最小非变牌）；先手为：单贡由末游先出，双贡由进贡牌较大者先出（同点由向头游进贡者先出），抗贡则由头游先出。</p>
        </section>

        <section className="gd-rules-card">
          <h3>💡 小技巧</h3>
          <ul className="gd-type-list">
            <li>炸弹和同花顺是关键胜负手，尽量留在关键轮次</li>
            <li>级牌是最大单牌，配合顺子/连对威力巨大</li>
            <li>队友之间要互相配合：队友出大牌时可以选择不出</li>
            <li>记牌：关注还剩几张级牌、几张王</li>
            <li>报牌：手牌剩 10 张及以下时向各家报牌；对手报牌后须重点拦截，别把炸弹留到对手头游之后</li>
          </ul>
        </section>
      </div>
    </div>
  );
}

export default GuandanRulesLearning;
