// ---- Module Quản Lý Nợ (Gộp theo người, Trả gộp FIFO, Bù trừ 2 chiều, Đồng bộ Ví & Lịch) ----
S.debts = S.debts || [];
S.debtPayments = S.debtPayments || [];

const normPerson = s => (s || '').trim().replace(/\s+/g, ' ').toLowerCase();
const debtPaid = id => S.debtPayments.filter(p => p.debtId === id).reduce((s, p) => s + p.amount, 0);
const debtRemain = d => Math.max(0, d.amount - debtPaid(d.id));
// So sánh thuần ngày dương lịch YYYY-MM-DD (local, bỏ giờ/phút/giây tránh lệch ngày)
function dayDiff(a, b) {
  const [y1, m1, d1] = a.split('-').map(Number);
  const [y2, m2, d2] = b.split('-').map(Number);
  return Math.round((new Date(y1, m1 - 1, d1) - new Date(y2, m2 - 1, d2)) / 86400000);
}
function debtDueState(d) {
  if (!d || !d.dueDate || !(debtRemain(d) > 0)) return null;
  const diff = dayDiff(d.dueDate, today());
  if (diff < 0) return { level: 'ov', prio: 3, days: -diff, label: 'Quá hạn ' + (-diff) + ' ngày' };
  if (diff <= 3) return { level: 'soon', prio: 2, days: diff, label: diff === 0 ? 'Đến hạn hôm nay' : ('Còn ' + diff + ' ngày') };
  return { level: 'fut', prio: 1, days: diff, label: 'Còn ' + diff + ' ngày' };
}
const isDebtOverdue = d => { const st = debtDueState(d); return !!st && st.level === 'ov'; };
const isDebtDueSoon = d => { const st = debtDueState(d); return !!st && st.level === 'soon'; };
function getDueAlertStats() {
  let ov = 0, soon = 0, earliest = null;
  (S.debts || []).forEach(d => {
    const st = debtDueState(d);
    if (!st || st.prio < 2) return;
    if (st.level === 'ov') ov++; else soon++;
    if (!earliest || d.dueDate < earliest.dueDate) earliest = d;
  });
  return { ov, soon, earliest };
}
function getDueMapByMonth(ym) {
  const map = {};
  (S.debts || []).forEach(d => {
    const st = debtDueState(d);
    if (!st || monthOf(d.dueDate) !== ym) return;
    const cur = map[d.dueDate] || { prio: 0, level: 'fut', count: 0 };
    cur.count++;
    if (st.prio > cur.prio) { cur.prio = st.prio; cur.level = st.level; }
    map[d.dueDate] = cur;
  });
  return map;
}
function getDueDebtsOnDate(ds) {
  return (S.debts || []).filter(d => d.dueDate === ds && debtRemain(d) > 0);
}
function quickRescheduleDebt(debtId) {
  const d = S.debts.find(x => x.id === debtId);
  if (!d) return;
  const v = prompt(`Đổi ngày hẹn trả cho ${d.person} (định dạng YYYY-MM-DD, để trống để bỏ hẹn):`, d.dueDate || today());
  if (v === null) return;
  const trim = v.trim();
  if (trim && !/^\d{4}-\d{2}-\d{2}$/.test(trim)) return alert('Định dạng ngày không hợp lệ (cần YYYY-MM-DD, ví dụ 2026-12-31)');
  d.dueDate = trim;
  save(); render(); renderDebtView();
  showToast(trim ? 'Đã đổi ngày hẹn sang ' + trim : 'Đã xóa ngày hẹn trả');
}
function jumpToEarliestDue() {
  const st = getDueAlertStats();
  if (!st.earliest) return;
  const [y, m] = st.earliest.dueDate.split('-').map(Number);
  calYear = y; calMonth = m - 1; calSelDate = st.earliest.dueDate;
  renderCalendar();
  openDayModal(st.earliest.dueDate);
}
function renderDayDueBlock(ds) {
  const list = getDueDebtsOnDate(ds);
  if (!list.length) return '';
  return `<div class="due-block">
    <div class="due-block-hd">⏰ Hẹn trả nợ trong ngày (${list.length})</div>
    ${list.map(d => {
      const st = debtDueState(d), rem = debtRemain(d);
      const dir = d.kind === 'lend' ? `<b>${escHtml(d.person)}</b> hẹn trả mình` : `Mình hẹn trả <b>${escHtml(d.person)}</b>`;
      const safeKey = normPerson(d.person).replace(/'/g, "\\'");
      return `<div class="due-row">
        <div style="cursor:pointer" onclick="closeDayModal();openDebtView('person');openPersonModal('${safeKey}')">
          <div style="font-size:13.5px">${dir} <span class="due-pill ${st.level}">${st.label}</span></div>
          <small style="color:#7D6754">Còn lại: <b class="${d.kind === 'lend' ? 'in' : 'out'}">${fmt(rem)}</b>${d.note ? ' • ' + escHtml(d.note) : ''}</small>
        </div>
        <div class="debt-acts" style="margin-top:6px">
          <button class="d-btn ${d.kind}" onclick="openDebtPay({mode:'single',debtId:'${d.id}'})">${d.kind === 'lend' ? 'Thu nợ' : 'Trả nợ'}</button>
          <button class="d-btn gray" onclick="quickRescheduleDebt('${d.id}')">📅 Đổi ngày hẹn</button>
        </div>
      </div>`;
    }).join('')}
  </div>`;
}

// Sinh dòng tiền ví từ Sổ Nợ (TUYỆT ĐỐI không vào Tổng Thu / Tổng Chi; gộp theo batchId để không cộng/trừ đúp)
function debtCashflows() {
  const out = [];
  (S.debts || []).forEach(d => {
    if (d.isOld || !d.acc) return;
    const isLend = d.kind === 'lend';
    out.push({
      type: 'debt', sub: isLend ? 'lend' : 'borrow', debtId: d.id,
      acc: d.acc, delta: isLend ? -d.amount : d.amount, amount: d.amount,
      date: d.date, label: (isLend ? 'Cho vay: ' : 'Đi vay: ') + d.person, note: d.note || ''
    });
  });
  const batches = {};
  (S.debtPayments || []).forEach(p => {
    if (p.kind !== 'payment' || !p.acc) return;
    const k = p.batchId || p.id;
    const d = S.debts.find(x => x.id === p.debtId);
    if (!d) return;
    if (!batches[k]) {
      const isLend = d.kind === 'lend';
      batches[k] = {
        type: 'debt', sub: isLend ? 'collect' : 'repay', batchId: k, debtId: d.id,
        acc: p.acc, delta: 0, amount: 0, date: p.date,
        label: (isLend ? 'Thu nợ: ' : 'Trả nợ: ') + d.person, note: p.note || ''
      };
    }
    batches[k].amount += p.amount;
    batches[k].delta += (d.kind === 'lend' ? p.amount : -p.amount);
  });
  Object.values(batches).forEach(b => out.push(b));
  return out;
}

function debtAccDelta(accId, monthFilter) {
  return debtCashflows()
    .filter(cf => cf.acc === accId && (!monthFilter || monthOf(cf.date) === monthFilter))
    .reduce((s, cf) => s + cf.delta, 0);
}

function debtRowHtml(cf, showDate) {
  const ac = accInfo(cf.acc);
  const sign = cf.delta >= 0 ? '+' : '-';
  const sub = (showDate ? cf.date + ' • ' : '') + ac.icon + ' ' + ac.short + (cf.note ? ' • ' + cf.note : '');
  const badge = cf.sub === 'lend' ? 'Cho vay' : cf.sub === 'borrow' ? 'Đi vay' : cf.sub === 'collect' ? 'Thu nợ' : 'Trả nợ';
  return `<div class="tx"><div class="tx-l" style="cursor:pointer" onclick="openDebtFromCal('${cf.debtId}')"><img src="assets/ico-vi.jpg" class="ti"><div><span class="debt-tag">${badge}</span> ${cf.label.replace(/^[^:]+:\s*/, '')}<small>${sub}</small></div></div><div class="trf" style="white-space:nowrap">${sign}${fmt(cf.amount)}</div></div>`;
}

// ---- Nhóm theo từng người (khớp tên không phân biệt hoa/thường, bỏ khoảng trắng thừa)
function groupDebtsByPerson() {
  const map = {};
  S.debts.forEach(d => {
    const k = normPerson(d.person);
    if (!k) return;
    if (!map[k]) map[k] = { key: k, name: d.person.trim(), debts: [], lendRem: 0, borrowRem: 0, openCount: 0, totalCount: 0, overdue: false, soon: false };
    const g = map[k];
    g.debts.push(d);
    g.totalCount++;
    const rem = debtRemain(d);
    if (rem > 0) {
      g.openCount++;
      if (d.kind === 'lend') g.lendRem += rem; else g.borrowRem += rem;
      if (isDebtOverdue(d)) g.overdue = true;
      else if (isDebtDueSoon(d)) g.soon = true;
    }
  });
  Object.values(map).forEach(g => { g.net = g.lendRem - g.borrowRem; });
  return Object.values(map);
}

// ---- Render Ô tóm tắt Công nợ trên trang Tổng quan
function renderDebtSummary() {
  const box = $('debtSummary');
  if (!box) return;
  const openLend = S.debts.filter(d => d.kind === 'lend' && debtRemain(d) > 0);
  const openBorrow = S.debts.filter(d => d.kind === 'borrow' && debtRemain(d) > 0);
  const lendTotal = openLend.reduce((s, d) => s + debtRemain(d), 0);
  const borrowTotal = openBorrow.reduce((s, d) => s + debtRemain(d), 0);
  const lendPeople = new Set(openLend.map(d => normPerson(d.person))).size;
  const borrowPeople = new Set(openBorrow.map(d => normPerson(d.person))).size;
  const al = getDueAlertStats();
  const badgeEl = $('debtAlertBadge');
  if (badgeEl) {
    if (al.ov || al.soon) {
      const parts = [];
      if (al.ov) parts.push(`${al.ov} quá hạn`);
      if (al.soon) parts.push(`${al.soon} sắp đến hạn`);
      badgeEl.innerHTML = `<button class="alert-pill ${al.ov ? 'ov' : 'soon'}" onclick="dStatus='due';openDebtView('person')">⚠ ${parts.join(' • ')}</button>`;
    } else badgeEl.innerHTML = '';
  }
  box.innerHTML = `
    <div class="debt-col lend" onclick="openDebtView('lend')">
      <small>Người khác nợ mình</small>
      <b>${fmt(lendTotal)}</b>
      <span>${lendPeople} người • ${openLend.length} khoản</span>
    </div>
    <div class="debt-col borrow" onclick="openDebtView('borrow')">
      <small>Nợ người khác</small>
      <b>${fmt(borrowTotal)}</b>
      <span>${borrowPeople} người • ${openBorrow.length} khoản</span>
    </div>`;
}

// ---- Màn hình Quản lý Nợ chi tiết (Sổ Nợ)
let dTab = 'person', dStatus = 'open', dSearch = '', activePersonKey = null, activeDebtId = null;

function openDebtView(tab) {
  if (tab) dTab = tab;
  $('debtView').classList.add('on');
  renderDebtView();
}
function closeDebtView() { $('debtView').classList.remove('on'); }
function openDebtFromCal(debtId) {
  closeDayModal();
  openDebtView('person');
  openDebtDetail(debtId);
}
function setDebtTab(t) { dTab = t; renderDebtView(); }
function setDebtStatus(st) { dStatus = st; renderDebtView(); }

function renderDebtView() {
  if (!$('debtView').classList.contains('on')) return;
  [...$('dTabSeg').children].forEach(b => b.classList.toggle('on', b.dataset.t === dTab));
  [...$('dStatusSeg').children].forEach(b => b.classList.toggle('on', b.dataset.s === dStatus));
  const q = normPerson(dSearch);
  const container = $('debtList');

  if (dTab === 'person') {
    let people = groupDebtsByPerson();
    if (q) people = people.filter(p => p.key.includes(q));
    if (dStatus === 'open') people = people.filter(p => p.openCount > 0);
    else if (dStatus === 'settled') people = people.filter(p => p.openCount === 0);
    else if (dStatus === 'due') people = people.filter(p => p.overdue || p.soon);
    people.sort((a, b) => (b.overdue - a.overdue) || (b.soon - a.soon) || Math.abs(b.net) - Math.abs(a.net) || (b.lendRem + b.borrowRem) - (a.lendRem + a.borrowRem));
    container.innerHTML = people.map(p => {
      const both = p.lendRem > 0 && p.borrowRem > 0;
      let netHtml = '';
      if (p.openCount === 0) netHtml = `<div class="debt-net settled">✅ Đã tất toán toàn bộ</div>`;
      else if (p.net > 0) netHtml = `<div class="debt-net lend">Họ còn nợ mình: +${fmt(p.net)}</div>`;
      else if (p.net < 0) netHtml = `<div class="debt-net borrow">Mình còn nợ họ: -${fmt(Math.abs(p.net))}</div>`;
      else netHtml = `<div class="debt-net even">⚖️ Hòa nhau — Có thể bù trừ tất toán</div>`;
      const safeKey = p.key.replace(/'/g, "\\'");
      const warnBadge = p.overdue ? '<span class="ov-badge">Quá hạn</span>' : (p.soon ? '<span class="soon-badge">Sắp đến hạn</span>' : '');
      return `<div class="debt-card" onclick="openPersonModal('${safeKey}')">
        <div class="debt-card-top">
          <div><b>${escHtml(p.name)}</b> ${warnBadge}<small>${p.openCount > 0 ? p.openCount + ' khoản đang mở' : p.totalCount + ' khoản đã xong'}</small></div>
        </div>
        ${netHtml}
        ${both ? `<div class="debt-both">Họ nợ: <b>${fmt(p.lendRem)}</b> &nbsp;|&nbsp; Mình nợ: <b>${fmt(p.borrowRem)}</b></div>` : ''}
        ${p.openCount > 0 ? `<div class="debt-acts" onclick="event.stopPropagation()">
          ${both ? `<button class="d-btn offset" onclick="openOffsetModal('${safeKey}')">⇄ Bù trừ</button>` : ''}
          ${p.net > 0 ? `<button class="d-btn lend" onclick="openDebtPay({mode:'person',personKey:'${safeKey}',kind:'lend'})">Thu nợ</button>` : ''}
          ${p.net < 0 ? `<button class="d-btn borrow" onclick="openDebtPay({mode:'person',personKey:'${safeKey}',kind:'borrow'})">Trả nợ</button>` : ''}
        </div>` : ''}
      </div>`;
    }).join('') || '<p class="debt-empty">Chưa có công nợ nào phù hợp.</p>';
  } else {
    const kind = dTab; // 'lend' | 'borrow'
    let list = S.debts.filter(d => d.kind === kind);
    if (q) list = list.filter(d => normPerson(d.person).includes(q));
    if (dStatus === 'open') list = list.filter(d => debtRemain(d) > 0);
    else if (dStatus === 'settled') list = list.filter(d => debtRemain(d) === 0);
    else if (dStatus === 'due') list = list.filter(d => isDebtOverdue(d) || isDebtDueSoon(d));
    list.sort((a, b) => (debtRemain(b) > 0) - (debtRemain(a) > 0) || b.date.localeCompare(a.date));
    container.innerHTML = list.map(d => debtItemCardHtml(d)).join('') || '<p class="debt-empty">Chưa có khoản nợ nào phù hợp.</p>';
  }
  if ($('personModal').classList.contains('on') && activePersonKey) renderPersonModal();
  if ($('debtDetailModal').classList.contains('on') && activeDebtId) renderDebtDetail();
}

function escHtml(s) { return (s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

function debtItemCardHtml(d) {
  const paid = debtPaid(d.id), rem = debtRemain(d), pct = d.amount > 0 ? Math.min(100, Math.round(paid / d.amount * 100)) : 100;
  const st = debtDueState(d);
  const badge = rem === 0 ? '<span class="ok-badge">Đã tất toán</span>' : (st && st.level === 'ov' ? `<span class="ov-badge">${st.label}</span>` : (st && st.level === 'soon' ? `<span class="soon-badge">${st.label}</span>` : ''));
  const ac = d.isOld ? 'Nợ cũ (không qua ví)' : (accInfo(d.acc).icon + ' ' + accInfo(d.acc).short);
  return `<div class="debt-card" onclick="openDebtDetail('${d.id}')">
    <div class="debt-card-top">
      <div><b>${escHtml(d.person)}</b> ${badge}<small>${d.date}${d.dueDate ? ' • Hẹn: ' + d.dueDate : ''} • ${ac}</small></div>
      <div style="text-align:right"><b class="${d.kind === 'lend' ? 'in' : 'out'}">${fmt(rem)}</b><small>Gốc: ${fmt(d.amount)}</small></div>
    </div>
    ${paid > 0 ? `<div class="debt-prog-wrap"><div class="bar" style="background:#EFE6D5"><i style="width:${pct}%;background:${d.kind === 'lend' ? '#7C9050' : '#D18A52'}"></i></div><small>Đã ${d.kind === 'lend' ? 'thu' : 'trả'}: ${fmt(paid)} (${pct}%)</small></div>` : ''}
    ${d.note ? `<div class="debt-note">📝 ${escHtml(d.note)}</div>` : ''}
    ${rem > 0 ? `<div class="debt-acts" onclick="event.stopPropagation()">
      <button class="d-btn ${d.kind}" onclick="openDebtPay({mode:'single',debtId:'${d.id}'})">${d.kind === 'lend' ? 'Thu nợ' : 'Trả nợ'}</button>
      <button class="d-btn gray" onclick="openDebtForm('${d.id}')">✏️ Sửa</button>
      <button class="d-btn gray" onclick="deleteDebt('${d.id}')">🗑</button>
    </div>` : ''}
  </div>`;
}

// ---- Chi tiết theo từng người
function openPersonModal(key) {
  activePersonKey = key;
  renderPersonModal();
  $('personModal').classList.add('on');
}
function closePersonModal() { activePersonKey = null; $('personModal').classList.remove('on'); }
function renderPersonModal() {
  const g = groupDebtsByPerson().find(p => p.key === activePersonKey);
  if (!g) return closePersonModal();
  $('pModalTitle').textContent = '👤 ' + g.name;
  $('pLend').textContent = fmt(g.lendRem);
  $('pBorrow').textContent = fmt(g.borrowRem);
  $('pNet').textContent = (g.net > 0 ? '+' : g.net < 0 ? '-' : '') + fmt(Math.abs(g.net));
  $('pNet').className = g.net > 0 ? 'in' : g.net < 0 ? 'out' : 'trf';
  const both = g.lendRem > 0 && g.borrowRem > 0;
  const safeKey = g.key.replace(/'/g, "\\'");
  const safeName = g.name.replace(/'/g, "\\'");
  $('pActions').innerHTML = `
    ${both ? `<button class="d-btn offset" onclick="openOffsetModal('${safeKey}')">⇄ Bù trừ công nợ</button>` : ''}
    ${g.lendRem > 0 ? `<button class="d-btn lend" onclick="openDebtPay({mode:'person',personKey:'${safeKey}',kind:'lend'})">Thu gộp (${fmt(g.lendRem)})</button>` : ''}
    ${g.borrowRem > 0 ? `<button class="d-btn borrow" onclick="openDebtPay({mode:'person',personKey:'${safeKey}',kind:'borrow'})">Trả gộp (${fmt(g.borrowRem)})</button>` : ''}
    <button class="d-btn gray" onclick="openDebtForm(null,'${safeName}')">+ Thêm khoản</button>`;
  const sorted = [...g.debts].sort((a, b) => (debtRemain(b) > 0) - (debtRemain(a) > 0) || b.date.localeCompare(a.date));
  $('pDebts').innerHTML = sorted.map(d => debtItemCardHtml(d)).join('');
  // Lịch sử trả / bù trừ của người này (gom theo batchId / offsetGroupId)
  const dIds = new Set(g.debts.map(d => d.id));
  const pays = S.debtPayments.filter(p => dIds.has(p.debtId));
  $('pHistory').innerHTML = renderPaymentHistoryHtml(pays);
}

function renderPaymentHistoryHtml(pays) {
  if (!pays.length) return '<p style="color:#8E7A66;font-size:13px;margin:4px 0">Chưa có lịch sử trả nợ hoặc bù trừ.</p>';
  const groups = [];
  const seen = new Set();
  pays.forEach(p => {
    if (p.kind === 'offset' && p.offsetGroupId) {
      if (seen.has('og:' + p.offsetGroupId)) return;
      seen.add('og:' + p.offsetGroupId);
      const all = S.debtPayments.filter(x => x.offsetGroupId === p.offsetGroupId);
      // Tổng bù trừ = tổng chiều lend (bằng chiều borrow)
      const amt = all.filter(x => { const d = S.debts.find(z => z.id === x.debtId); return d && d.kind === 'lend'; }).reduce((s, x) => s + x.amount, 0) || p.amount;
      groups.push({ kind: 'offset', id: p.offsetGroupId, date: p.date, amount: amt, note: p.note || 'Bù trừ công nợ 2 chiều' });
    } else {
      const bk = p.batchId || p.id;
      if (seen.has('b:' + bk)) return;
      seen.add('b:' + bk);
      const all = S.debtPayments.filter(x => (x.batchId || x.id) === bk);
      const d = S.debts.find(z => z.id === p.debtId);
      const amt = all.reduce((s, x) => s + x.amount, 0);
      groups.push({ kind: 'payment', debtKind: d ? d.kind : 'lend', id: bk, date: p.date, acc: p.acc, amount: amt, note: p.note || '', split: all.length > 1 ? all.length : 0 });
    }
  });
  groups.sort((a, b) => b.date.localeCompare(a.date));
  return groups.map(g => {
    if (g.kind === 'offset') {
      return `<div class="tx"><div><span class="debt-tag offset">⇄ Bù trừ</span> ${escHtml(g.note)}<small>${g.date} • Không tác động ví</small></div><div class="trf" style="white-space:nowrap">${fmt(g.amount)}<button onclick="deleteOffsetGroup('${g.id}')" title="Hoàn tác bù trừ">🗑</button></div></div>`;
    }
    const ac = g.acc ? (accInfo(g.acc).icon + ' ' + accInfo(g.acc).short) : 'Không qua ví';
    const lbl = g.debtKind === 'lend' ? 'Thu nợ' : 'Trả nợ';
    return `<div class="tx"><div><span class="debt-tag">${lbl}</span> ${g.split ? `(gộp ${g.split} khoản) ` : ''}${escHtml(g.note)}<small>${g.date} • ${ac}</small></div><div class="${g.debtKind === 'lend' ? 'in' : 'out'}" style="white-space:nowrap">${g.debtKind === 'lend' ? '+' : '-'}${fmt(g.amount)}<button onclick="deletePaymentBatch('${g.id}')" title="Xóa & hoàn tác ví">🗑</button></div></div>`;
  }).join('');
}

// ---- Chi tiết 1 khoản nợ cụ thể
function openDebtDetail(id) {
  activeDebtId = id;
  renderDebtDetail();
  $('debtDetailModal').classList.add('on');
}
function closeDebtDetail() { activeDebtId = null; $('debtDetailModal').classList.remove('on'); }
function renderDebtDetail() {
  const d = S.debts.find(x => x.id === activeDebtId);
  if (!d) return closeDebtDetail();
  const paid = debtPaid(d.id), rem = debtRemain(d);
  $('ddTitle').textContent = (d.kind === 'lend' ? '📤 Cho vay: ' : '📥 Đi vay: ') + d.person;
  $('ddBody').innerHTML = `
    <div class="sum" style="background:#F9F3E5;border:1px solid #E6D9C2;border-radius:12px;padding:8px;margin-bottom:10px">
      <div><small>Tiền gốc</small><b>${fmt(d.amount)}</b></div>
      <div><small>Đã ${d.kind === 'lend' ? 'thu' : 'trả'}</small><b class="in">${fmt(paid)}</b></div>
      <div><small>Còn lại</small><b class="${d.kind === 'lend' ? 'in' : 'out'}">${fmt(rem)}</b></div>
    </div>
    <p style="font-size:13px;color:#7D6754;margin:4px 0">Ngày phát sinh: <b>${d.date}</b>${d.dueDate ? ` • Hẹn trả: <b>${d.dueDate}</b>${isDebtOverdue(d) ? ' <span class="ov-badge">Quá hạn</span>' : ''}` : ''}</p>
    <p style="font-size:13px;color:#7D6754;margin:4px 0">Nguồn ví: <b>${d.isOld ? 'Ghi nhận nợ cũ (không tác động ví)' : accInfo(d.acc).icon + ' ' + accInfo(d.acc).name}</b></p>
    ${d.note ? `<p style="font-size:13px;margin:4px 0">Ghi chú: ${escHtml(d.note)}</p>` : ''}
    <div class="debt-acts" style="margin:10px 0">
      ${rem > 0 ? `<button class="d-btn ${d.kind}" onclick="openDebtPay({mode:'single',debtId:'${d.id}'})">${d.kind === 'lend' ? 'Thu nợ' : 'Trả nợ'}</button>` : ''}
      <button class="d-btn gray" onclick="openDebtForm('${d.id}')">✏️ Sửa khoản</button>
      <button class="d-btn red" onclick="deleteDebt('${d.id}')">🗑 Xóa khoản</button>
    </div>
    <h3 style="font-size:14px;margin:10px 0 6px">Lịch sử thu / trả &amp; bù trừ</h3>
    ${renderPaymentHistoryHtml(S.debtPayments.filter(p => p.debtId === d.id))}`;
}

// ---- Form Tạo / Sửa khoản nợ
let dfEditId = null, dfKind = 'lend', dfAcc = S.lastAcc || 'wallet';
function setDfKind(k) {
  dfKind = k;
  [...$('dfKindSeg').children].forEach(b => b.classList.toggle('on', b.dataset.k === k));
  $('dfAccLbl').textContent = k === 'lend' ? 'Ví nguồn (xuất tiền cho vay)' : 'Ví nhận (nhận tiền đi vay)';
}
function renderDfAccChips() {
  if (!ACCOUNTS.some(a => a.id === dfAcc)) dfAcc = ACCOUNTS[0].id;
  $('dfAccChips').innerHTML = ACCOUNTS.map(a => `<button type="button" class="chip ${a.id === dfAcc ? 'on' : ''}" onclick="dfAcc='${a.id}';renderDfAccChips()">${a.icon} ${a.short}</button>`).join('');
}
function renderPersonSuggestions() {
  const names = groupDebtsByPerson().map(p => p.name);
  $('dfPersonList').innerHTML = names.map(n => `<option value="${escHtml(n)}">`).join('');
  const q = normPerson($('dfPerson').value);
  const filtered = q ? names.filter(n => normPerson(n).includes(q)) : names.slice(0, 8);
  $('dfPersonChips').innerHTML = filtered.map(n => `<button type="button" class="wf-chip" style="padding:4px 9px;font-size:12px" onclick="$('dfPerson').value=this.dataset.n;renderPersonSuggestions()" data-n="${escHtml(n)}">${escHtml(n)}</button>`).join('');
}
function toggleDfOld() {
  $('dfAccWrap').style.display = $('dfOld').checked ? 'none' : '';
}
function openDebtForm(editId, presetPerson) {
  dfEditId = editId || null;
  if (dfEditId) {
    const d = S.debts.find(x => x.id === dfEditId);
    if (!d) return;
    $('dfTitle').textContent = '✏️ Sửa khoản nợ';
    setDfKind(d.kind);
    $('dfPerson').value = d.person;
    $('dfAmount').value = Math.round(d.amount).toLocaleString('vi-VN');
    $('dfDate').value = d.date;
    $('dfDue').value = d.dueDate || '';
    $('dfOld').checked = !!d.isOld;
    dfAcc = d.acc || S.lastAcc || ACCOUNTS[0].id;
    $('dfNote').value = d.note || '';
  } else {
    $('dfTitle').textContent = '➕ Thêm khoản nợ mới';
    setDfKind(dTab === 'borrow' ? 'borrow' : 'lend');
    $('dfPerson').value = presetPerson || '';
    $('dfAmount').value = '';
    $('dfDate').value = today();
    $('dfDue').value = '';
    $('dfOld').checked = false;
    dfAcc = S.lastAcc || ACCOUNTS[0].id;
    $('dfNote').value = '';
  }
  toggleDfOld();
  renderDfAccChips();
  renderPersonSuggestions();
  $('debtFormModal').classList.add('on');
}
function closeDebtForm() { dfEditId = null; $('debtFormModal').classList.remove('on'); }
function saveDebtForm() {
  const person = ($('dfPerson').value || '').trim().replace(/\s+/g, ' ');
  const amount = parseMoneyInput($('dfAmount'));
  const date = $('dfDate').value || today();
  const dueDate = $('dfDue').value || '';
  const isOld = $('dfOld').checked;
  const note = ($('dfNote').value || '').trim();
  if (!person) return alert('Vui lòng nhập tên người liên quan');
  if (!(amount > 0)) return alert('Vui lòng nhập số tiền lớn hơn 0');
  if (!isOld && (!dfAcc || !ACCOUNTS.some(a => a.id === dfAcc))) return alert('Vui lòng chọn tài khoản ví');
  if (!isOld) S.lastAcc = dfAcc;

  if (dfEditId) {
    const d = S.debts.find(x => x.id === dfEditId);
    if (!d) return closeDebtForm();
    const alreadyPaid = debtPaid(d.id);
    if (amount < alreadyPaid) {
      return alert(`Không thể sửa số tiền gốc (${fmt(amount)}) nhỏ hơn số tiền đã trả/bù trừ (${fmt(alreadyPaid)}).`);
    }
    if (d.kind !== dfKind && alreadyPaid > 0) {
      return alert('Khoản nợ này đã có lịch sử trả/bù trừ, hãy xóa các đợt trả trước khi đổi chiều Cho vay ↔ Đi vay.');
    }
    d.kind = dfKind; d.person = person; d.amount = amount; d.date = date;
    d.dueDate = dueDate; d.isOld = isOld; d.acc = isOld ? '' : dfAcc; d.note = note;
    if (activePersonKey && activePersonKey !== normPerson(person)) activePersonKey = normPerson(person);
  } else {
    S.debts.push({
      id: 'd' + Date.now() + Math.random().toString(36).slice(2, 5),
      kind: dfKind, person, amount, date, dueDate, isOld, acc: isOld ? '' : dfAcc, note
    });
  }
  save(); render(); renderDebtView();
  closeDebtForm();
}

// ---- Thu nợ / Trả nợ (hỗ trợ trả lẻ 1 khoản & trả gộp FIFO theo người)
let dpCtx = null, dpAcc = S.lastAcc || 'wallet';
function renderDpAccChips() {
  if (!ACCOUNTS.some(a => a.id === dpAcc)) dpAcc = ACCOUNTS[0].id;
  $('dpAccChips').innerHTML = ACCOUNTS.map(a => `<button type="button" class="chip ${a.id === dpAcc ? 'on' : ''}" onclick="dpAcc='${a.id}';renderDpAccChips()">${a.icon} ${a.short}</button>`).join('');
}
function openDebtPay(ctx) {
  dpCtx = ctx;
  dpAcc = S.lastAcc || ACCOUNTS[0].id;
  let maxAmt = 0, title = '', sub = '', isLend = true;
  if (ctx.mode === 'single') {
    const d = S.debts.find(x => x.id === ctx.debtId);
    if (!d) return;
    maxAmt = debtRemain(d); isLend = d.kind === 'lend';
    title = (isLend ? '💰 Thu nợ: ' : '💸 Trả nợ: ') + d.person;
    sub = `Khoản ngày ${d.date} • Còn lại: ${fmt(maxAmt)}`;
  } else {
    const g = groupDebtsByPerson().find(p => p.key === ctx.personKey);
    if (!g) return;
    isLend = ctx.kind === 'lend';
    maxAmt = isLend ? g.lendRem : g.borrowRem;
    const cnt = g.debts.filter(d => d.kind === ctx.kind && debtRemain(d) > 0).length;
    title = (isLend ? '💰 Thu gộp: ' : '💸 Trả gộp: ') + g.name;
    sub = `Phân bổ FIFO cho ${cnt} khoản đang mở • Tổng còn lại: ${fmt(maxAmt)}`;
  }
  if (!(maxAmt > 0)) return alert('Không còn số dư nợ để thanh toán');
  dpCtx.maxAmt = maxAmt; dpCtx.isLend = isLend;
  $('dpTitle').textContent = title;
  $('dpSub').textContent = sub;
  $('dpAccLbl').textContent = isLend ? 'Ví nhận tiền thu nợ' : 'Ví chi tiền trả nợ';
  $('dpAmount').value = Math.round(maxAmt).toLocaleString('vi-VN');
  $('dpDate').value = today();
  $('dpNote').value = '';
  renderDpAccChips();
  $('debtPayModal').classList.add('on');
}
function closeDebtPay() { dpCtx = null; $('debtPayModal').classList.remove('on'); }
function saveDebtPay() {
  if (!dpCtx) return;
  const amount = parseMoneyInput($('dpAmount'));
  if (!(amount > 0)) return alert('Vui lòng nhập số tiền lớn hơn 0');
  if (amount > dpCtx.maxAmt) return alert(`Số tiền không được vượt quá số còn lại (${fmt(dpCtx.maxAmt)}).`);
  if (!dpAcc || !ACCOUNTS.some(a => a.id === dpAcc)) return alert('Vui lòng chọn tài khoản ví');
  const date = $('dpDate').value || today();
  const note = ($('dpNote').value || '').trim();
  S.lastAcc = dpAcc;
  const batchId = 'b' + Date.now() + Math.random().toString(36).slice(2, 5);

  if (dpCtx.mode === 'single') {
    S.debtPayments.push({
      id: 'dp' + Date.now() + Math.random().toString(36).slice(2, 5),
      debtId: dpCtx.debtId, kind: 'payment', amount, date, acc: dpAcc, note, batchId
    });
  } else {
    // Phân bổ FIFO: ưu tiên khoản cũ nhất trước (date tăng dần)
    const targets = S.debts
      .filter(d => normPerson(d.person) === dpCtx.personKey && d.kind === dpCtx.kind && debtRemain(d) > 0)
      .sort((a, b) => a.date.localeCompare(b.date));
    let left = amount;
    targets.forEach(d => {
      if (left <= 0) return;
      const take = Math.min(left, debtRemain(d));
      if (take > 0) {
        S.debtPayments.push({
          id: 'dp' + Date.now() + Math.random().toString(36).slice(2, 5),
          debtId: d.id, kind: 'payment', amount: take, date, acc: dpAcc, note, batchId
        });
        left -= take;
      }
    });
  }
  save(); render(); renderDebtView();
  closeDebtPay();
  showToast((dpCtx.isLend ? 'Đã thu nợ ' : 'Đã trả nợ ') + fmt(amount));
}

// ---- Bù trừ công nợ 2 chiều (Offset / Netting — KHÔNG tác động ví, KHÔNG vào Thu/Chi)
let offCtx = null;
function openOffsetModal(personKey) {
  const g = groupDebtsByPerson().find(p => p.key === personKey);
  if (!g || !(g.lendRem > 0 && g.borrowRem > 0)) return alert('Cần có công nợ cả 2 chiều mới có thể bù trừ');
  const maxOff = Math.min(g.lendRem, g.borrowRem);
  offCtx = { personKey, name: g.name, lendRem: g.lendRem, borrowRem: g.borrowRem, maxOff };
  $('offTitle').textContent = '⇄ Bù trừ công nợ: ' + g.name;
  $('offLend').textContent = fmt(g.lendRem);
  $('offBorrow').textContent = fmt(g.borrowRem);
  $('offAmount').value = Math.round(maxOff).toLocaleString('vi-VN');
  $('offDate').value = today();
  $('offNote').value = '';
  updateOffsetPreview();
  $('debtOffsetModal').classList.add('on');
}
function closeOffsetModal() { offCtx = null; $('debtOffsetModal').classList.remove('on'); }
function updateOffsetPreview() {
  if (!offCtx) return;
  const x = parseMoneyInput($('offAmount'));
  const nLend = Math.max(0, offCtx.lendRem - x), nBorrow = Math.max(0, offCtx.borrowRem - x);
  if (x <= 0 || x > offCtx.maxOff) {
    $('offPreview').innerHTML = `<span class="out">Số tiền bù trừ phải từ 1đ đến ${fmt(offCtx.maxOff)}</span>`;
  } else if (nLend === 0 && nBorrow === 0) {
    $('offPreview').innerHTML = `<span class="in">✅ Sau bù trừ: Hai bên hết nợ nhau (0đ)</span>`;
  } else if (nLend > 0) {
    $('offPreview').innerHTML = `Sau bù trừ: <b>${escHtml(offCtx.name)}</b> còn nợ mình <b class="in">${fmt(nLend)}</b>`;
  } else {
    $('offPreview').innerHTML = `Sau bù trừ: Mình còn nợ <b>${escHtml(offCtx.name)}</b> <b class="out">${fmt(nBorrow)}</b>`;
  }
}
function saveOffset() {
  if (!offCtx) return;
  const x = parseMoneyInput($('offAmount'));
  if (!(x > 0) || x > offCtx.maxOff) return alert(`Số tiền bù trừ phải lớn hơn 0 và không vượt quá ${fmt(offCtx.maxOff)}`);
  const date = $('offDate').value || today();
  const note = ($('offNote').value || '').trim() || 'Bù trừ công nợ 2 chiều';
  const offsetGroupId = 'og' + Date.now() + Math.random().toString(36).slice(2, 5);
  // Trừ FIFO đồng thời ở cả 2 chiều (lend và borrow)
  ['lend', 'borrow'].forEach(kind => {
    const list = S.debts
      .filter(d => normPerson(d.person) === offCtx.personKey && d.kind === kind && debtRemain(d) > 0)
      .sort((a, b) => a.date.localeCompare(b.date));
    let left = x;
    list.forEach(d => {
      if (left <= 0) return;
      const take = Math.min(left, debtRemain(d));
      if (take > 0) {
        S.debtPayments.push({
          id: 'dp' + Date.now() + Math.random().toString(36).slice(2, 5),
          debtId: d.id, kind: 'offset', amount: take, date, acc: '', note, offsetGroupId
        });
        left -= take;
      }
    });
  });
  save(); render(); renderDebtView();
  closeOffsetModal();
  showToast('Đã bù trừ ' + fmt(x) + ' (không ảnh hưởng ví)');
}

// ---- Hoàn tác / Xóa (Rollback đồng bộ 2 chiều)
function deletePaymentBatch(batchId) {
  if (!confirm('Xóa đợt thu/trả nợ này? Số dư ví và số tiền còn lại của khoản nợ sẽ được hoàn tác.')) return;
  S.debtPayments = S.debtPayments.filter(p => (p.batchId || p.id) !== batchId);
  save(); render(); renderDebtView();
  showToast('Đã hoàn tác đợt thanh toán');
}
function deleteOffsetGroup(offsetGroupId) {
  if (!confirm('Hoàn tác lệnh bù trừ này? Số tiền sẽ được cộng trả lại đồng thời cho cả hai chiều Cho vay và Đi vay.')) return;
  S.debtPayments = S.debtPayments.filter(p => p.offsetGroupId !== offsetGroupId);
  save(); render(); renderDebtView();
  showToast('Đã hoàn tác bù trừ 2 chiều');
}
function deleteDebt(debtId) {
  const d = S.debts.find(x => x.id === debtId);
  if (!d) return;
  const relPays = S.debtPayments.filter(p => p.debtId === debtId);
  const offGroups = new Set(relPays.filter(p => p.kind === 'offset' && p.offsetGroupId).map(p => p.offsetGroupId));
  let msg = `Xóa khoản ${d.kind === 'lend' ? 'cho vay' : 'đi vay'} ${fmt(d.amount)} (${d.person})?`;
  if (!d.isOld) msg += '\nSố dư ví của khoản gốc và các đợt trả đi kèm sẽ được hoàn tác.';
  if (offGroups.size > 0) msg += `\nKhoản này có ${offGroups.size} lệnh bù trừ 2 chiều — hệ thống sẽ tự hoàn tác luôn chiều đối ứng để tránh lệch sổ.`;
  if (!confirm(msg)) return;
  S.debts = S.debts.filter(x => x.id !== debtId);
  S.debtPayments = S.debtPayments.filter(p => p.debtId !== debtId && !(p.offsetGroupId && offGroups.has(p.offsetGroupId)));
  if (activeDebtId === debtId) closeDebtDetail();
  save(); render(); renderDebtView();
  showToast('Đã xóa và hoàn tác công nợ');
}
