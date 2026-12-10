/**
 * Mailer.gs — transactional email via MailApp (sends from the script owner's
 * Google account). Note the Gmail daily quota: ~100 recipients/day on a free
 * consumer account, more on Workspace. Password-reset emails are the main
 * consumer; failures are logged but never block the API response.
 */

var Mailer = {};

Mailer.send_ = function (to, subject, htmlBody) {
  try {
    MailApp.sendEmail({ to: to, subject: subject, htmlBody: htmlBody });
    return true;
  } catch (err) {
    console.error('Mail send failed: ' + err);
    return false;
  }
};

function mailShell_(title, innerHtml) {
  return '' +
    '<div style="font-family:Segoe UI,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e5e7eb;border-radius:12px">' +
    '<h2 style="margin:0 0 12px;color:#111827">' + title + '</h2>' +
    innerHtml +
    '<p style="margin:20px 0 0;font-size:12px;color:#9ca3af">Sent by SplitSpend (Spendee × Splitwise hybrid) via Google Apps Script.</p>' +
    '</div>';
}

Mailer.sendWelcome_ = function (email, name) {
  Mailer.send_(email, 'Welcome to SplitSpend 👋', mailShell_(
    'Welcome, ' + escapeHtml_(name) + '!',
    '<p style="color:#374151">Your SplitSpend account is ready. You can now create a family or trip group, track expenses, split bills and stay within budget — together with the people you share money with.</p>' +
    '<p style="color:#374151">Tip: open the app, create a group, then share the invite code so others can join.</p>'
  ));
};

Mailer.sendPasswordReset_ = function (email, name, token, frontendUrl) {
  var link = frontendUrl + '/?reset=' + encodeURIComponent(token);
  Mailer.send_(email, 'Reset your SplitSpend password', mailShell_(
    'Password reset',
    '<p style="color:#374151">Hi ' + escapeHtml_(name || 'there') + ',</p>' +
    '<p style="color:#374151">Click the button below to choose a new password. The link expires in 30 minutes.</p>' +
    '<p style="margin:20px 0"><a href="' + link + '" style="background:#4f46e5;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;display:inline-block">Choose a new password</a></p>' +
    '<p style="color:#6b7280;font-size:13px">Or paste this code into the app:<br><code style="background:#f3f4f6;padding:2px 6px;border-radius:4px">' + token + '</code></p>' +
    '<p style="color:#6b7280;font-size:13px">If you did not request this, you can safely ignore this email.</p>'
  ));
};

Mailer.sendPasswordChanged_ = function (email, name) {
  Mailer.send_(email, 'Your SplitSpend password was changed', mailShell_(
    'Password changed',
    '<p style="color:#374151">Hi ' + escapeHtml_(name || 'there') + ',</p>' +
    '<p style="color:#374151">Your SplitSpend password was changed. All other devices have been signed out.</p>' +
    '<p style="color:#6b7280;font-size:13px">If this was not you, please secure your account immediately.</p>'
  ));
};

function escapeHtml_(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}