/** District Six Scenario Player gradebook receiver.
 *  Run setup() once, then Deploy > New deployment > Web app (Execute as: Me, Who has access: Anyone).
 */
const KEY = 'qRvi9bWHPF9ueP20F5ueHgqE';
const FOLDER_NAME = 'Lab Scenarios';
const SECTIONS = ['Scene Size-Up', 'Primary', 'History', 'Secondary', 'Monitoring', 'Treatment', 'Reassess', 'Transport', 'Report'];
const RUN_HEAD = ['Saved', 'Run ID', 'Lab', 'Case', 'Title', 'Evaluator', 'Student', 'Role', 'Score %', 'Result', 'Critical fails', ...SECTIONS, 'Minutes', 'EMCE skills', 'Notes', 'Missed items', 'Narrative', 'EMCE entered'];

function sheet_() {
  const id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  return SpreadsheetApp.openById(id);
}

function setup() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('SHEET_ID')) return Logger.log('Already set up: ' + sheet_().getUrl());
  const ss = SpreadsheetApp.create('District Six Scenario Gradebook');
  const runs = ss.getSheets()[0].setName('Runs');
  runs.getRange(1, 1, 1, RUN_HEAD.length).setValues([RUN_HEAD]).setFontWeight('bold');
  runs.setFrozenRows(1);
  const roster = ss.insertSheet('Roster');
  roster.getRange(1, 1, 1, 3).setValues([['Name', 'Cohort', 'Active (Y/N)']]).setFontWeight('bold');
  roster.setFrozenRows(1);
  const sum = ss.insertSheet('Summary');
  sum.getRange('A1').setValue('By student');
  sum.getRange('A2').setFormula("=IFERROR(QUERY({Runs!G2:G,Runs!I2:I,ARRAYFORMULA(IF(Runs!J2:J=\"PASS\",1,0))},\"select Col1, count(Col2), avg(Col2), sum(Col3) where Col1 is not null group by Col1 label Col1 'Student', count(Col2) 'Runs', avg(Col2) 'Avg %', sum(Col3) 'Passed'\",0),\"No runs yet\")");
  sum.getRange('G1').setValue('By case');
  sum.getRange('G2').setFormula("=IFERROR(QUERY({Runs!D2:D,Runs!I2:I,ARRAYFORMULA(IF(Runs!J2:J=\"PASS\",1,0))},\"select Col1, count(Col2), avg(Col2), sum(Col3) where Col1 is not null group by Col1 label Col1 'Case', count(Col2) 'Student runs', avg(Col2) 'Avg %', sum(Col3) 'Passed'\",0),\"No runs yet\")");
  const it = DriveApp.getFoldersByName(FOLDER_NAME);
  if (it.hasNext()) DriveApp.getFileById(ss.getId()).moveTo(it.next());
  props.setProperty('SHEET_ID', ss.getId());
  Logger.log('Created: ' + ss.getUrl());
}

function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

function doGet(e) {
  if ((e.parameter.key || '') !== KEY) return json_({ ok: false, error: 'key' });
  if (e.parameter.action === 'roster') {
    const v = sheet_().getSheetByName('Roster').getDataRange().getValues().slice(1)
      .filter(r => r[0] && String(r[2] || 'Y').toUpperCase() !== 'N').map(r => ({ name: String(r[0]), cohort: String(r[1] || '') }));
    return json_({ ok: true, roster: v });
  }
  return json_({ ok: true, ping: true });
}

function doPost(e) {
  let p;
  try { p = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, error: 'bad json' }); }
  if (p.key !== KEY) return json_({ ok: false, error: 'key' });
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    const runs = sheet_().getSheetByName('Runs');
    const ids = runs.getRange(2, 2, Math.max(1, runs.getLastRow() - 1), 1).getValues().flat();
    if (ids.indexOf(p.runId) >= 0) return json_({ ok: true, duplicate: true });
    const missed = (p.items || []).filter(i => i.got < i.pts).map(i => `${i.item} (${i.got}/${i.pts})`).join('; ');
    const rows = (p.students || []).map(s => [new Date(), p.runId, p.lab, p.caseId, p.title, p.evaluator, s.name, s.role, p.pct, p.pass ? 'PASS' : 'FAIL',
      (p.crit || []).join('; '), ...SECTIONS.map(n => (p.sections && p.sections[n]) ? "'" + p.sections[n] : ''), Math.round((p.seconds || 0) / 6) / 10,
      [s.role, ...(p.skills || [])].join(', '), p.notes || '', missed, p.narrative || '', '']);
    if (rows.length) runs.getRange(runs.getLastRow() + 1, 1, rows.length, RUN_HEAD.length).setValues(rows);
    return json_({ ok: true, rows: rows.length });
  } finally { lock.releaseLock(); }
}
