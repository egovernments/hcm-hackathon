/**
 * Dastak evidence logger (Google Apps Script web app).
 *
 * Receives one test run or visit from the phone, saves its photos and audio
 * into a new subfolder of the "Dastak test evidence" Drive folder, and appends
 * one row to the "Runs" tab of the Dastak test log sheet.
 *
 * Deploy: Extensions > Apps Script in the Dastak test log sheet, paste this,
 * Deploy > New deployment > Web app, Execute as: Me, Who has access: Anyone.
 * The phone posts with Content-Type text/plain (no CORS preflight).
 *
 * Phone check of the saving path: open the web app URL with ?page=test added.
 *
 * Payload (JSON):
 * {
 *   kind: "camera" | "voice" | "server" | "visit",
 *   testId: "C3", tester: "Sanjana", phone: "Pixel 7, Chrome",
 *   summary: "12 photos, largest 138 KB, GPS 9 m",
 *   transcript: "...",                       // optional
 *   photos: ["<jpeg base64>", ...],          // optional
 *   audio: { mimeType: "audio/webm", base64: "..." },  // optional
 *   details: { ... }                         // optional, any JSON
 * }
 */

var FOLDER_ID = '1EwxdSi89yrrmCwtSOgi3j9LF78otC_Lt';
var SHEET_ID = '1riXWpMg8VComXg5I5Q3lUgEsfNj-_vOX7YpbpWxyI0E';
var TAB = 'Runs';

function doPost(e) {
  try {
    return json(saveRun(JSON.parse(e.postData.contents)));
  } catch (err) {
    return json({ ok: false, error: String(err) });
  }
}

function doGet(e) {
  if (e && e.parameter && e.parameter.page === 'test') {
    return HtmlService.createHtmlOutput(TEST_PAGE)
      .setTitle('Dastak evidence check')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1');
  }
  return json({ ok: true, service: 'dastak-evidence' });
}

function saveRun(data) {
  var now = new Date();
  var stamp = Utilities.formatDate(now, 'Asia/Kolkata', 'yyyy-MM-dd HH:mm:ss');
  var name = stamp.replace(/[: ]/g, '-') + ' ' + (data.kind || 'run') + ' ' + (data.testId || '');
  var folder = DriveApp.getFolderById(FOLDER_ID).createFolder(name.trim());

  var photos = data.photos || [];
  for (var i = 0; i < photos.length; i++) {
    var bytes = Utilities.base64Decode(photos[i]);
    folder.createFile(Utilities.newBlob(bytes, 'image/jpeg', 'photo-' + pad(i + 1) + '.jpg'));
  }

  var hasAudio = false;
  if (data.audio && data.audio.base64) {
    var type = data.audio.mimeType || 'audio/webm';
    var ext = type.indexOf('mp4') >= 0 || type.indexOf('m4a') >= 0 ? 'm4a'
      : type.indexOf('mpeg') >= 0 ? 'mp3'
      : type.indexOf('ogg') >= 0 ? 'ogg'
      : type.indexOf('wav') >= 0 ? 'wav' : 'webm';
    folder.createFile(Utilities.newBlob(Utilities.base64Decode(data.audio.base64), type, 'audio.' + ext));
    hasAudio = true;
  }

  if (data.transcript) {
    folder.createFile('transcript.txt', data.transcript, MimeType.PLAIN_TEXT);
  }

  SpreadsheetApp.openById(SHEET_ID).getSheetByName(TAB).appendRow([
    stamp,
    data.kind || '',
    data.testId || '',
    data.tester || '',
    data.phone || '',
    data.summary || '',
    (data.transcript || '').slice(0, 45000),
    photos.length,
    hasAudio ? 'yes' : 'no',
    folder.getUrl(),
    JSON.stringify(data.details || {}).slice(0, 45000)
  ].map(cell));

  return { ok: true, folder: folder.getUrl() };
}

// Anyone can post here: text that looks like a formula is stored as plain text.
function cell(value) {
  return typeof value === 'string' && /^[=+\-@\t\r]/.test(value) ? "'" + value : value;
}

function pad(n) {
  return n < 10 ? '0' + n : String(n);
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

var TEST_PAGE = [
  '<div style="font-family:sans-serif;font-size:18px;max-width:480px;margin:16px auto;line-height:1.6">',
  '<h2 style="font-weight:500">Dastak evidence check</h2>',
  '<p>Your name<br><input id="t" style="font-size:18px;width:100%" value="Tahera"></p>',
  '<p>1. Take a photo<br><input id="p" type="file" accept="image/*" capture="environment"></p>',
  '<p>2. Record a short voice note<br><input id="a" type="file" accept="audio/*" capture></p>',
  '<p><button id="s" style="font-size:20px;padding:12px 24px">3. Save</button></p>',
  '<p id="r"></p>',
  '</div>',
  '<script>',
  'function read(f){return new Promise(function(ok){if(!f){ok(null);return;}var r=new FileReader();r.onload=function(){ok({type:f.type,b64:String(r.result).split(",")[1]});};r.readAsDataURL(f);});}',
  'function shrink(f){return new Promise(function(ok){if(!f){ok(null);return;}var img=new Image();img.onload=function(){var s=Math.min(1,1024/Math.max(img.width,img.height));var c=document.createElement("canvas");c.width=Math.round(img.width*s);c.height=Math.round(img.height*s);c.getContext("2d").drawImage(img,0,0,c.width,c.height);ok(c.toDataURL("image/jpeg",0.7).split(",")[1]);};img.src=URL.createObjectURL(f);});}',
  'document.getElementById("s").onclick=function(){',
  ' var r=document.getElementById("r");r.textContent="Saving...";',
  ' var pf=document.getElementById("p").files[0],af=document.getElementById("a").files[0];',
  ' Promise.all([shrink(pf),read(af)]).then(function(x){',
  '  var d={kind:"setup",testId:"PHONE-CHECK",tester:document.getElementById("t").value,phone:navigator.userAgent.slice(0,80),summary:"phone check of the saving path",photos:x[0]?[x[0]]:[]};',
  '  if(x[1]){d.audio={mimeType:x[1].type||"audio/webm",base64:x[1].b64};}',
  '  google.script.run.withSuccessHandler(function(res){r.innerHTML=res.ok?"Saved. <a target=_blank href=\'"+res.folder+"\'>Open the folder</a>":"Not saved";}).withFailureHandler(function(e){r.textContent="Not saved: "+e.message;}).saveRun(d);',
  ' });',
  '};',
  '</script>'
].join('\n');
