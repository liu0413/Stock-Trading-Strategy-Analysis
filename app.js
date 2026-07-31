const STORE_KEY = 'tradeCompass.v1';
const ALGORITHM = 'rules-v1.0';
const initialState = { profile: {}, records: [], positions: [], cash: 0 };
let state = loadState();

function loadState() {
  try { return { ...initialState, ...JSON.parse(localStorage.getItem(STORE_KEY)) }; }
  catch { return structuredClone(initialState); }
}
function saveState() { localStorage.setItem(STORE_KEY, JSON.stringify(state)); updateDashboard(); renderHistory(); renderPositions(); }
function formObject(form) {
  const data = new FormData(form), result = {};
  for (const key of new Set(data.keys())) {
    const values = data.getAll(key);
    result[key] = values.length > 1 ? values : values[0];
  }
  return result;
}
function number(v) { return Number(v) || 0; }
function clamp(v, min = 0, max = 100) { return Math.max(min, Math.min(max, Math.round(v))); }
function escapeHtml(v='') { return String(v).replace(/[&<>'"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c])); }

function showView(id) {
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === id));
  document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('active', b.dataset.view === id));
  window.scrollTo({top: 0, behavior: 'smooth'});
  if (id === 'history') renderHistory();
  if (id === 'positions') { renderPositions(); identifyMissingSecurities(); }
}
document.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => showView(b.dataset.view)));
document.querySelectorAll('[data-go]').forEach(b => b.addEventListener('click', () => showView(b.dataset.go)));
document.querySelectorAll('input[type=range]').forEach(r => r.addEventListener('input', () => r.nextElementSibling.value = r.value));

function riskMetrics(d) {
  const entry = number(d.entry), stop = number(d.stop), target = number(d.target), amount = number(d.amount), equity = number(d.equity);
  const shares = entry > 0 ? amount / entry : 0;
  const riskCash = shares * Math.abs(entry - stop);
  const accountRisk = equity > 0 ? riskCash / equity * 100 : 0;
  const rr = Math.abs(entry - stop) > 0 ? Math.abs(target - entry) / Math.abs(entry - stop) : 0;
  const position = equity > 0 ? amount / equity * 100 : 0;
  return { accountRisk, rr, position };
}

document.querySelector('#pretrade-form').addEventListener('submit', e => {
  e.preventDefault(); const d = formObject(e.currentTarget); const m = riskMetrics(d);
  const hasRiskLimit = number(state.profile.maxRisk) > 0;
  const hasPositionLimit = number(state.profile.maxPosition) > 0;
  const maxRisk = number(state.profile.maxRisk);
  const maxPosition = number(state.profile.maxPosition);
  const logic = number(d.logic) * 4;
  const market = number(d.market) * 3;
  const asset = number(d.asset) * 3;
  const riskReward = clamp((m.rr / 2.5) * 25, 4, 25);
  const portfolio = number(d.portfolio) * 3;
  const discipline = (d.planned ? 3 : 0) + (d.eventChecked ? 2 : 0) + (d.notFomo ? 3 : 0) + (d.concentrationOk ? 2 : 0);
  let raw = logic + market + asset + riskReward + portfolio + discipline;
  const issues = [], positives = []; let cap = 100;
  if (hasRiskLimit && m.accountRisk > maxRisk) { issues.push(`单笔账户风险 ${m.accountRisk.toFixed(2)}%，超过账户上限 ${maxRisk}%`); cap = Math.min(cap, 50); }
  else if (hasRiskLimit) positives.push(`单笔账户风险 ${m.accountRisk.toFixed(2)}%，处于账户上限内`);
  else positives.push(`本次单笔账户风险为 ${m.accountRisk.toFixed(2)}%；尚未设置账户级上限，本项仅记录不封顶`);
  if (hasPositionLimit && m.position > maxPosition) { issues.push(`单标的仓位 ${m.position.toFixed(1)}%，超过账户上限 ${maxPosition}%`); cap = Math.min(cap, 50); }
  else if (!hasPositionLimit) positives.push(`本次单标的仓位为 ${m.position.toFixed(1)}%；尚未设置账户级上限，本项仅记录不封顶`);
  if (m.rr < 1.5) issues.push(`盈亏比仅 ${m.rr.toFixed(2)}，安全边际偏低`); else positives.push(`计划盈亏比 ${m.rr.toFixed(2)}`);
  if (!d.eventChecked) issues.push('尚未确认近期财报、公告或宏观事件');
  if (!d.notFomo) issues.push('情绪纪律未确认，建议至少冷静等待 15 分钟');
  if (!d.planned) issues.push('此次操作不属于预先制定的计划');
  if (number(d.logic) >= 4) positives.push('交易逻辑清晰度较高');
  const score = Math.min(clamp(raw), cap);
  const confidence = state.records.filter(r => r.type === 'pretrade').length >= 30 ? '中' : '低（个人样本不足）';
  const conclusion = score >= 85 ? '条件优秀，仍须遵守风险边界' : score >= 70 ? '可以考虑，先处理薄弱项' : score >= 55 ? '优势不足，建议等待或缩小仓位' : '不建议按当前方案执行';
  const record = { id: crypto.randomUUID(), type:'pretrade', createdAt:new Date().toISOString(), score, cap, title:`${d.symbol} · ${d.action}`, summary:conclusion, algorithm:ALGORITHM, input:d, metrics:m, issues };
  state.records.unshift(record); saveState();
  renderResult('pretrade-result', score, conclusion, confidence, issues, positives);
});

let operationSequence = 0;
function operationTemplate(){
  operationSequence += 1;
  return `<article class="operation-item" data-operation-id="${operationSequence}"><div class="operation-title"><strong>操作 <span class="operation-number"></span></strong><button class="remove-operation" type="button" aria-label="删除此操作">删除</button></div><div class="operation-grid"><label>时间<input data-field="time" type="time"></label><label>股票代码 / 名称<input data-field="symbol" required placeholder="例如 600519"></label><label>操作方向<select data-field="action"><option>买入</option><option>加仓</option><option>减仓</option><option>清仓</option><option>做空</option><option>回补</option></select></label><label>成交价格<input data-field="price" type="number" min="0" step="0.0001"></label><label>成交金额<input data-field="amount" type="number" min="0" step="1"></label><label class="plan-check"><input data-field="planned" type="checkbox" checked> 符合事前计划</label></div><label>本次理由与执行备注<textarea data-field="notes" placeholder="为何操作、是否有滑点、是否临时改变计划……"></textarea></label></article>`;
}
function refreshOperations(){
  const items=[...document.querySelectorAll('#operation-list .operation-item')];
  items.forEach((item,index)=>{item.querySelector('.operation-number').textContent=index+1;item.querySelector('.remove-operation').disabled=items.length===1;});
  document.querySelector('#review-form [name=trades]').value=items.length;
}
function addOperation(){document.querySelector('#operation-list').insertAdjacentHTML('beforeend',operationTemplate());refreshOperations();}
function collectOperations(){
  return [...document.querySelectorAll('#operation-list .operation-item')].map(item=>{
    const value=field=>item.querySelector(`[data-field="${field}"]`).value;
    return {time:value('time'),symbol:value('symbol'),action:value('action'),price:number(value('price')),amount:number(value('amount')),planned:item.querySelector('[data-field="planned"]').checked,notes:value('notes')};
  });
}
document.querySelector('#add-operation').addEventListener('click',addOperation);
document.querySelector('#operation-list').addEventListener('click',event=>{
  const button=event.target.closest('.remove-operation');if(!button)return;
  button.closest('.operation-item').remove();refreshOperations();
});

document.querySelector('#review-form').addEventListener('submit', e => {
  e.preventDefault(); const d = formObject(e.currentTarget); d.operations=collectOperations(); d.trades=d.operations.length;
  const unplannedCount=d.operations.filter(operation=>!operation.planned).length;
  if(unplannedCount)d.unplanned='on';
  let score = number(d.plan)*4 + number(d.execution)*5 + number(d.risk)*5 + number(d.evidence)*3 + number(d.emotion)*2 + number(d.completeness);
  const issues=[], positives=[];
  if (d.unplanned) {score-=8;issues.push(unplannedCount?`${unplannedCount} 次操作偏离事前计划：-8 分`:'计划外操作：-8 分');}
  if (d.movedStop) {score-=12;issues.push('擅自移动或取消止损：-12 分');}
  if (d.overRisk) {score-=15;issues.push('风险或仓位超限：-15 分');}
  if (d.revenge) {score-=10;issues.push('FOMO / 报复交易：-10 分');}
  score=clamp(score);
  if(number(d.execution)>=4) positives.push('执行纪律良好');
  if(number(d.risk)>=4) positives.push('风险控制符合计划');
  positives.push(`已明确下一次改进动作：${d.improvement}`);
  const quality=score>=80?'过程可靠，继续保持可重复性':score>=65?'整体合格，但存在需要修正的偏差':'过程风险较高，下一次应先减少操作频率';
  const resultLabel=number(d.pnl)>=0?(score>=70?'好决策 / 好结果':'坏决策 / 幸运盈利'):(score>=70?'好决策 / 暂时坏结果':'坏决策 / 坏结果');
  const record={id:crypto.randomUUID(),type:'review',createdAt:new Date().toISOString(),score,title:`${d.date} · 每日复盘`,summary:resultLabel,algorithm:ALGORITHM,input:d,issues};
  state.records.unshift(record);saveState();renderResult('review-result',score,quality,resultLabel,issues,positives);
});

function renderResult(id, score, title, sub, issues, positives) {
  const el=document.getElementById(id); el.classList.remove('hidden');
  el.innerHTML=`<div class="result-score"><strong>${score}</strong><small>/ 100<br>${escapeHtml(sub)}</small></div><div><h2>${escapeHtml(title)}</h2><p>${issues.length?'需要优先处理：':'未触发明显违规项。'}</p>${issues.length?`<ul>${issues.map(x=>`<li>${escapeHtml(x)}</li>`).join('')}</ul>`:''}${positives.length?`<p>积极因素</p><ul>${positives.map(x=>`<li>${escapeHtml(x)}</li>`).join('')}</ul>`:''}</div>`;
  el.scrollIntoView({behavior:'smooth',block:'center'});
}

function money(value){
  return new Intl.NumberFormat('zh-CN',{style:'currency',currency:'CNY',maximumFractionDigits:2}).format(number(value));
}
function price(value){
  return number(value).toLocaleString('zh-CN',{minimumFractionDigits:4,maximumFractionDigits:4});
}
function securityId(symbol){
  const code=String(symbol).trim().replace(/\.(SH|SZ|BJ|HK)$/i,'');
  if(/^\d{5}$/.test(code))return `116.${code}`;
  if(/^\d{6}$/.test(code))return `${/^[569]/.test(code)?1:0}.${code}`;
  return null;
}
async function identifySecurity(position){
  if(!securityId(position.symbol)){position.identifyStatus='unsupported';position.identifyError='暂不支持该证券代码格式';saveState();return;}
  position.identifyStatus='loading';renderPositions();
  try{
    const response=await fetch(`/api/security?symbol=${encodeURIComponent(position.symbol)}`);
    const data=await response.json();
    if(!response.ok||!data.ok)throw new Error(data.error||'名称识别失败');
    position.name=data.name;position.identifyStatus='done';position.identifyError='';position.identifiedAt=new Date().toISOString();
  }catch(error){position.identifyStatus='failed';position.identifyError=location.protocol==='file:'?'请通过本地服务器地址打开网页':error.message;}
  saveState();
}
const identityRequests=new Set();
async function identifyMissingSecurities(){
  const missing=state.positions.filter(position=>!position.name&&!identityRequests.has(position.id));
  for(const position of missing){
    identityRequests.add(position.id);
    await identifySecurity(position);
  }
}
function renderPositions(){
  const positions=Array.isArray(state.positions)?state.positions:[];
  const marketValue=positions.reduce((sum,p)=>sum+number(p.quantity)*number(p.currentPrice),0);
  const totalCost=positions.reduce((sum,p)=>sum+number(p.quantity)*number(p.avgCost),0);
  const pnl=marketValue-totalCost, assets=marketValue+number(state.cash);
  const ratio=assets>0?marketValue/assets*100:0, pnlRate=totalCost>0?pnl/totalCost*100:0;
  document.querySelector('#position-assets').textContent=money(assets);
  document.querySelector('#position-market-value').textContent=money(marketValue);
  document.querySelector('#position-ratio').textContent=`总仓位 ${ratio.toFixed(1)}%`;
  const pnlEl=document.querySelector('#position-pnl');pnlEl.textContent=`${pnl>=0?'+':''}${money(pnl)}`;pnlEl.classList.toggle('loss',pnl<0);pnlEl.classList.toggle('profit',pnl>0);
  document.querySelector('#position-pnl-rate').textContent=`收益率 ${pnlRate>=0?'+':''}${pnlRate.toFixed(2)}%`;
  document.querySelector('#position-count').textContent=positions.length;
  document.querySelector('#portfolio-cash').value=state.cash||'';
  document.querySelector('#positions-empty').hidden=positions.length>0;
  document.querySelector('#positions-body').innerHTML=positions.map(position=>{
    const value=number(position.quantity)*number(position.currentPrice), itemPnl=(number(position.currentPrice)-number(position.avgCost))*number(position.quantity), weight=assets>0?value/assets*100:0;
    const retry=position.identifyStatus==='failed'||position.identifyStatus==='unsupported'?`<button class="position-identify" type="button" data-id="${position.id}">重新识别</button>`:'';
    const name=position.name||({loading:'识别中…',failed:position.identifyError||'识别失败',unsupported:position.identifyError||'暂不支持该代码'}[position.identifyStatus]||'待识别');
    return `<tr><td><strong>${escapeHtml(position.symbol)}</strong></td><td>${escapeHtml(name)}</td><td>${number(position.quantity).toLocaleString('zh-CN')}</td><td>¥${price(position.avgCost)}</td><td>¥${price(position.currentPrice)}</td><td>${money(value)}</td><td class="${itemPnl<0?'loss':'profit'}">${itemPnl>=0?'+':''}${money(itemPnl)}</td><td><span class="weight-bar"><i style="width:${Math.min(weight,100)}%"></i></span>${weight.toFixed(1)}%</td><td><div class="position-actions">${retry}<button class="position-delete" type="button" data-id="${position.id}">删除</button></div></td></tr>`;
  }).join('');
}

document.querySelector('#position-form').addEventListener('submit',event=>{
  event.preventDefault();const data=formObject(event.currentTarget);
  if(state.positions.some(position=>position.symbol.trim().toLowerCase()===data.symbol.trim().toLowerCase())){alert('该标的已经存在。请先删除原记录，再录入最新持仓。');return;}
  const position={id:crypto.randomUUID(),symbol:data.symbol.trim(),identifyStatus:'loading',quantity:number(data.quantity),avgCost:number(data.avgCost),currentPrice:number(data.currentPrice),createdAt:new Date().toISOString()};
  state.positions.push(position);event.currentTarget.reset();saveState();identifySecurity(position);
});
document.querySelector('#save-cash').addEventListener('click',()=>{
  state.cash=Math.max(0,number(document.querySelector('#portfolio-cash').value));saveState();
  const saved=document.querySelector('#cash-saved');saved.textContent='已保存';setTimeout(()=>saved.textContent='',1600);
});
document.querySelector('#positions-body').addEventListener('click',event=>{
  const identifyButton=event.target.closest('.position-identify');
  if(identifyButton){const item=state.positions.find(position=>position.id===identifyButton.dataset.id);if(item)identifySecurity(item);return;}
  const button=event.target.closest('.position-delete');if(!button)return;
  const position=state.positions.find(item=>item.id===button.dataset.id);if(!position)return;
  if(confirm(`确认删除 ${position.symbol} 的持仓记录？`)){state.positions=state.positions.filter(item=>item.id!==position.id);saveState();}
});

const profileForm=document.querySelector('#profile-form');
function fillProfile(){
  profileForm.reset();
  Object.entries(state.profile).forEach(([key,value])=>{
    const controls=[...profileForm.querySelectorAll(`[name="${key}"]`)];
    if(!controls.length)return;
    if(controls[0].type==='checkbox'){
      const selected=Array.isArray(value)?value:[value];
      controls.forEach(control=>control.checked=selected.includes(control.value));
    }else controls[0].value=value;
  });
}
profileForm.addEventListener('submit',e=>{e.preventDefault();state.profile=formObject(e.currentTarget);saveState();const s=document.querySelector('#profile-saved');s.textContent='已保存';setTimeout(()=>s.textContent='',1800);});

function percentile(values, ratio){
  if(!values.length)return 0;
  const sorted=[...values].sort((a,b)=>a-b), index=(sorted.length-1)*ratio;
  const lower=Math.floor(index), upper=Math.ceil(index);
  return sorted[lower]+(sorted[upper]-sorted[lower])*(index-lower);
}
function renderRiskHabitSummary(){
  const el=document.querySelector('#risk-habit-summary');
  const trades=state.records.filter(record=>record.type==='pretrade'&&record.metrics);
  const missingRisk=!number(state.profile.maxRisk), missingPosition=!number(state.profile.maxPosition);
  if(!missingRisk&&!missingPosition){el.innerHTML='<p class="eyebrow">RISK PROFILE</p><h3>账户级边界已经设置</h3><p>系统仍会持续观察实际操作；账户上限不会根据历史习惯自动修改。</p>';return;}
  if(trades.length<10){el.innerHTML=`<p class="eyebrow">HABIT LEARNING</p><h3>正在了解你的风险习惯</h3><p>已记录 ${trades.length} 次事前操作。至少积累 10 次后，这里会展示常用风险和仓位区间；留空参数不会影响当前评分。</p>`;return;}
  const risks=trades.map(r=>r.metrics.accountRisk).filter(Number.isFinite), positions=trades.map(r=>r.metrics.position).filter(Number.isFinite);
  const riskMedian=percentile(risks,.5), riskHigh=percentile(risks,.75), positionMedian=percentile(positions,.5), positionHigh=percentile(positions,.75);
  el.innerHTML=`<p class="eyebrow">HABIT LEARNING</p><h3>你的日常操作风险画像</h3><p>基于最近 ${trades.length} 次记录：单笔账户风险中位数为 <b>${riskMedian.toFixed(2)}%</b>，75% 的记录不超过 <b>${riskHigh.toFixed(2)}%</b>；单标的仓位中位数为 <b>${positionMedian.toFixed(1)}%</b>，75% 的记录不超过 <b>${positionHigh.toFixed(1)}%</b>。</p><small>这是对历史习惯的总结，不代表安全上限。系统不会未经确认自动写入账户级限制。</small>`;
}

function updateDashboard(){
  const rec=state.records, reviews=rec.filter(r=>r.type==='review');
  document.querySelector('#metric-count').textContent=rec.length;
  document.querySelector('#latest-score').textContent=rec[0]?.score??'--';
  document.querySelector('#metric-review').textContent=reviews.length?Math.round(reviews.reduce((a,r)=>a+r.score,0)/reviews.length):'--';
  document.querySelector('#metric-risk').textContent=rec.filter(r=>r.cap&&r.cap<100).length;
  const required=['market','style','device'];document.querySelector('#metric-profile').textContent=required.filter(k=>!state.profile[k]||(Array.isArray(state.profile[k])&&!state.profile[k].length)).length;
  renderRiskHabitSummary();
}
let historyFilter='all';
document.querySelectorAll('[data-filter]').forEach(b=>b.addEventListener('click',()=>{historyFilter=b.dataset.filter;document.querySelectorAll('[data-filter]').forEach(x=>x.classList.toggle('active',x===b));renderHistory();}));
function renderHistory(){
  const list=document.querySelector('#history-list');let items=state.records;if(historyFilter!=='all')items=items.filter(r=>r.type===historyFilter);
  if(!items.length){list.innerHTML='<div class="empty">还没有记录。完成一次事前预评或每日复盘后，会显示在这里。</div>';return;}
  list.innerHTML=items.map(r=>`<article class="history-item"><div class="score">${r.score}</div><div><h3>${escapeHtml(r.title)}</h3><p>${new Date(r.createdAt).toLocaleString('zh-CN')} · ${escapeHtml(r.summary)}</p></div><span class="tag">${r.type==='pretrade'?'事前预评':'每日复盘'}</span></article>`).join('');
}
document.querySelector('#export-data').addEventListener('click',()=>{const blob=new Blob([JSON.stringify(state,null,2)],{type:'application/json'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=`交易罗盘备份-${new Date().toISOString().slice(0,10)}.json`;a.click();URL.revokeObjectURL(a.href);});
document.querySelector('#import-data').addEventListener('change',async e=>{try{const parsed=JSON.parse(await e.target.files[0].text());if(!parsed.profile||!Array.isArray(parsed.records))throw Error();state=parsed;saveState();fillProfile();alert('数据导入成功');}catch{alert('文件格式无效，未导入任何数据。');}e.target.value='';});
document.querySelector('#clear-data').addEventListener('click',()=>{if(confirm('确认清除当前浏览器中的全部设置和记录？此操作无法撤销。')){state=structuredClone(initialState);saveState();profileForm.reset();}});
document.querySelector('#review-form [name=date]').value=new Date().toISOString().slice(0,10);
addOperation();
fillProfile();updateDashboard();renderHistory();renderPositions();
