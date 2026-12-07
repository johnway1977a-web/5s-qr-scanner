const STATION = 'AC Beverage';
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

function doPost(event) {
  try {
    const properties = PropertiesService.getScriptProperties();
    const secret = properties.getProperty('GATEWAY_SECRET');
    const envelope = JSON.parse(event.postData.contents);
    if (!secret || typeof envelope.body !== 'string' ||
        !Number.isSafeInteger(envelope.timestamp) ||
        Math.abs(Date.now() - envelope.timestamp) > 60000) {
      return reply_({ok: false, code: 'UNAUTHORIZED'});
    }
    const expected = Utilities.base64Encode(Utilities.computeHmacSha256Signature(
      envelope.timestamp + '.' + envelope.body, secret, Utilities.Charset.UTF_8
    ));
    if (!matchesSignature_(expected, envelope.signature)) {
      return reply_({ok: false, code: 'UNAUTHORIZED'});
    }
    return reply_(record_(JSON.parse(envelope.body), properties));
  } catch (error) {
    console.error(error.message);
    return reply_({ok: false, code: 'SAVE_FAILED'});
  }
}

function matchesSignature_(expected, received) {
  if (typeof received !== 'string' || received.length !== expected.length) return false;
  let difference = 0;
  for (let i = 0; i < expected.length; i++) {
    difference |= expected.charCodeAt(i) ^ received.charCodeAt(i);
  }
  return difference === 0;
}

function reply_(result) {
  return ContentService.createTextOutput(JSON.stringify(result))
    .setMimeType(ContentService.MimeType.JSON);
}

function badgeIsValid_(badge) {
  return badge && typeof badge.employeeId === 'string' &&
    /^\d{1,20}$/.test(badge.employeeId) &&
    ['firstName', 'lastName', 'region'].every(field =>
      typeof badge[field] === 'string' && badge[field].trim() &&
      badge[field].length <= 100 && !/^[=+@-]/.test(badge[field].trim())
    );
}

function record_(request, properties) {
  const {action, employee, incomingEmployee, requestId, photo, workstation} = request;
  if (!['START', 'COMPLETE', 'TRANSFER'].includes(action) ||
      workstation !== STATION || !badgeIsValid_(employee) ||
      typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(requestId)) {
    return {ok: false, code: 'INVALID_REQUEST'};
  }

  let bytes;
  if (action === 'TRANSFER') {
    if (!badgeIsValid_(incomingEmployee) || incomingEmployee.employeeId === employee.employeeId) {
      return {ok: false, code: 'INVALID_TRANSFER'};
    }
  } else {
    if (!photo || photo.mimeType !== 'image/jpeg' || typeof photo.base64 !== 'string' ||
        photo.base64.length > Math.ceil(MAX_PHOTO_BYTES / 3) * 4 ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(photo.base64)) {
      return {ok: false, code: 'INVALID_PHOTO'};
    }
    bytes = Utilities.base64Decode(photo.base64);
    if (bytes.length < 4 || bytes.length > MAX_PHOTO_BYTES ||
        (bytes[0] & 255) !== 255 || (bytes[1] & 255) !== 216 || (bytes[2] & 255) !== 255) {
      return {ok: false, code: 'INVALID_PHOTO'};
    }
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const sheet = SpreadsheetApp.openById(properties.getProperty('TEST_SHEET_ID'))
      .getSheetByName('Raw Data');
    const rows = sheet.getDataRange().getValues().slice(1);
    const prior = rows.find(row => row[11] === requestId);
    if (prior) {
      if (prior[5] !== action || String(prior[1]) !== employee.employeeId ||
          String(prior[12] || '') !== (incomingEmployee?.employeeId || '')) {
        return {ok: false, code: 'REQUEST_CONFLICT'};
      }
      return {ok: true, action, sessionId: prior[9], elapsedSeconds: prior[10]};
    }

    const sessions = new Map();
    for (const row of rows) {
      if (row[4] !== STATION) continue;
      if (row[5] === 'START') {
        sessions.set(row[9], {id: row[9], started: row[0], owner: String(row[1])});
      } else if (row[5] === 'TRANSFER' && sessions.has(row[9])) {
        sessions.get(row[9]).owner = String(row[12]);
      } else if (row[5] === 'COMPLETE') {
        sessions.delete(row[9]);
      }
    }
    const open = [...sessions.values()].find(session => session.owner === employee.employeeId);
    if (action === 'START' && open) return {ok: false, code: 'ACTIVE_SESSION'};
    if (action !== 'START' && !open) return {ok: false, code: 'NO_ACTIVE_SESSION'};
    if (action === 'TRANSFER' &&
        [...sessions.values()].some(session => session.owner === incomingEmployee.employeeId)) {
      return {ok: false, code: 'RECIPIENT_HAS_ACTIVE_SESSION'};
    }

    const now = new Date();
    const sessionId = open ? open.id : '5S-' + Utilities.getUuid();
    const elapsedSeconds = action === 'COMPLETE' ? Math.round((now - new Date(open.started)) / 1000) : '';
    let photoUrl = '';
    if (bytes) {
      const folder = DriveApp.getFolderById(properties.getProperty('TEST_PHOTO_FOLDER_ID'));
      const name = requestId + '.jpg';
      const files = folder.getFilesByName(name);
      const file = files.hasNext() ? files.next() : folder.createFile(Utilities.newBlob(bytes, 'image/jpeg', name));
      photoUrl = file.getUrl();
    }

    const rowNumber = sheet.getLastRow() + 1;
    sheet.getRange(rowNumber, 2).setNumberFormat('@');
    sheet.getRange(rowNumber, 13).setNumberFormat('@');
    sheet.getRange(rowNumber, 1, 1, 13).setValues([[
      now, employee.employeeId, employee.firstName.trim(), employee.lastName.trim(),
      STATION, action, photoUrl, '', '', sessionId, elapsedSeconds,
      requestId, action === 'TRANSFER' ? incomingEmployee.employeeId : ''
    ]]);
    SpreadsheetApp.flush();
    return {ok: true, action, sessionId, elapsedSeconds};
  } finally {
    lock.releaseLock();
  }
}
