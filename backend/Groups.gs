/**
 * Groups.gs — groups (family / trip / friends), membership and invites.
 * Every group has a base currency; all balances normalise to it.
 */

var Groups = {};

var GROUP_TYPES = ['family', 'trip', 'friends', 'other'];

Groups.createGroup_ = function (payload, user) {
  var name = requireString_(payload.name, 'Group name', 80);
  var type = String(payload.type || 'family').toLowerCase();
  if (GROUP_TYPES.indexOf(type) === -1) type = 'other';
  var currency = requireCurrency_(payload.currency || 'USD', 'Currency');

  return withLock_(function () {
    var group = insert_('Groups', {
      name: name,
      type: type,
      currency: currency,
      ownerId: user.userId,
      inviteCode: randomCode_(6),
      syncSecret: randomCode_(24, 'abcdefghijklmnopqrstuvwxyz0123456789'),
      createdAt: nowIso_(),
      archived: ''
    });
    insert_('GroupMembers', {
      groupId: group.groupId,
      userId: user.userId,
      joinedAt: nowIso_(),
      role: 'owner'
    });
    // Seed a couple of wallets so the group is usable immediately.
    insert_('Wallets', {
      groupId: group.groupId, name: 'Cash', type: 'cash', currency: currency,
      openingBalance: 0, archived: '', createdAt: nowIso_()
    });
    insert_('Wallets', {
      groupId: group.groupId, name: 'Bank', type: 'bank', currency: currency,
      openingBalance: 0, archived: '', createdAt: nowIso_()
    });
    logActivity_(group.groupId, user.userId, 'group.created', { name: name, type: type });
    bumpVersion_(group.groupId);
    return { group: publicGroup_(group, user.userId) };
  });
};

Groups.joinGroup_ = function (payload, user) {
  var code = String(payload.inviteCode || '').trim().toUpperCase();
  if (!code) throw apiError_('VALIDATION', 'Invite code is required.');

  return withLock_(function () {
    var groups = query_('Groups', function (g) {
      return String(g.inviteCode).toUpperCase() === code && !g.archived;
    });
    if (!groups.length) throw apiError_('NOT_FOUND', 'No group found for that invite code.');
    var group = groups[0];

    var existing = query_('GroupMembers', function (m) {
      return String(m.groupId) === String(group.groupId) && String(m.userId) === String(user.userId);
    });
    if (!existing.length) {
      insert_('GroupMembers', {
        groupId: group.groupId, userId: user.userId, joinedAt: nowIso_(), role: 'member'
      });
      logActivity_(group.groupId, user.userId, 'member.joined', {});
      bumpVersion_(group.groupId);
    }
    return { group: publicGroup_(group, user.userId), joined: existing.length === 0 };
  });
};

Groups.membersOf_ = function (groupId) {
  return query_('GroupMembers', function (m) { return String(m.groupId) === String(groupId); });
};

Groups.isMember_ = function (groupId, userId) {
  return Groups.membersOf_(groupId).some(function (m) { return String(m.userId) === String(userId); });
};

Groups.assertMember_ = function (groupId, userId) {
  if (!Groups.isMember_(groupId, userId)) {
    throw apiError_('FORBIDDEN', 'You are not a member of this group.');
  }
};

Groups.groupOf_ = function (groupId) {
  var groups = query_('Groups', function (g) { return String(g.groupId) === String(groupId); });
  return groups.length ? groups[0] : null;
};

function publicGroup_(group, userId) {
  if (!group) return null;
  var members = Groups.membersOf_(group.groupId);
  return {
    groupId: String(group.groupId),
    name: String(group.name),
    type: String(group.type),
    currency: String(group.currency),
    ownerId: String(group.ownerId),
    inviteCode: String(group.inviteCode),
    syncSecret: String(group.syncSecret),
    createdAt: String(group.createdAt),
    memberCount: members.length,
    isOwner: String(group.ownerId) === String(userId),
    isMember: members.some(function (m) { return String(m.userId) === String(userId); })
  };
}

Groups.listMyGroups_ = function (user) {
  var mine = query_('GroupMembers', function (m) { return String(m.userId) === String(user.userId); });
  var out = [];
  for (var i = 0; i < mine.length; i++) {
    var group = Groups.groupOf_(mine[i].groupId);
    if (!group || group.archived) continue;
    var members = Groups.membersOf_(group.groupId);
    out.push(publicGroup_(group, user.userId));
  }
  // Sort by most recent activity.
  out.sort(function (a, b) { return a.name.localeCompare(b.name); });
  return out;
};

Groups.getGroup_ = function (payload, user) {
  var groupId = requireString_(payload.groupId, 'groupId');
  Groups.assertMember_(groupId, user.userId);
  var group = Groups.groupOf_(groupId);
  if (!group) throw apiError_('NOT_FOUND', 'Group not found.');

  var members = Groups.membersOf_(groupId);
  var memberViews = [];
  for (var i = 0; i < members.length; i++) {
    var u = Auth.findUserById_(members[i].userId);
    memberViews.push({
      userId: String(members[i].userId),
      name: u ? String(u.name) : '(removed user)',
      email: u ? String(u.email) : '',
      role: String(members[i].role),
      joinedAt: String(members[i].joinedAt)
    });
  }

  return {
    group: publicGroup_(group, user.userId),
    members: memberViews,
    wallets: Wallets.listWallets_({ groupId: groupId }, user),
    categories: Expenses.listCategories_({ groupId: groupId }, user),
    budgets: Wallets.listBudgets_({ groupId: groupId }, user),
    recurring: Wallets.listRecurring_({ groupId: groupId }, user),
    version: metaGet_('v:' + groupId, 0)
  };
};

Groups.updateGroup_ = function (payload, user) {
  var groupId = requireString_(payload.groupId, 'groupId');
  Groups.assertMember_(groupId, user.userId);
  var group = Groups.groupOf_(groupId);
  if (!group) throw apiError_('NOT_FOUND', 'Group not found.');
  if (String(group.ownerId) !== String(user.userId)) {
    throw apiError_('FORBIDDEN', 'Only the group owner can edit group settings.');
  }

  var patch = {};
  if (payload.name !== undefined) patch.name = requireString_(payload.name, 'Group name', 80);
  if (payload.type !== undefined) {
    var t = String(payload.type).toLowerCase();
    patch.type = GROUP_TYPES.indexOf(t) !== -1 ? t : 'other';
  }
  if (payload.currency !== undefined) patch.currency = requireCurrency_(payload.currency, 'Currency');

  if (Object.keys(patch).length) {
    withLock_(function () {
      update_('Groups', groupId, patch);
      logActivity_(groupId, user.userId, 'group.updated', patch);
      bumpVersion_(groupId);
    });
  }
  return { group: publicGroup_(Groups.groupOf_(groupId), user.userId) };
};

Groups.leaveGroup_ = function (payload, user) {
  var groupId = requireString_(payload.groupId, 'groupId');
  var group = Groups.groupOf_(groupId);
  if (!group) throw apiError_('NOT_FOUND', 'Group not found.');
  if (String(group.ownerId) === String(user.userId)) {
    throw apiError_('FORBIDDEN', 'Owners cannot leave their group. Transfer ownership or delete the group instead.');
  }
  return withLock_(function () {
    deleteWhere_('GroupMembers', function (m) {
      return String(m.groupId) === String(groupId) && String(m.userId) === String(user.userId);
    });
    logActivity_(groupId, user.userId, 'member.left', {});
    bumpVersion_(groupId);
    return { ok: true };
  });
};

Groups.removeMember_ = function (payload, user) {
  var groupId = requireString_(payload.groupId, 'groupId');
  var targetUserId = requireString_(payload.userId, 'userId');
  Groups.assertMember_(groupId, user.userId);
  var group = Groups.groupOf_(groupId);
  if (!group) throw apiError_('NOT_FOUND', 'Group not found.');

  var isOwner = String(group.ownerId) === String(user.userId);
  var isSelf = String(targetUserId) === String(user.userId);
  if (!isOwner && !isSelf) {
    throw apiError_('FORBIDDEN', 'Only the group owner can remove other members.');
  }
  if (String(targetUserId) === String(group.ownerId) && !isSelf) {
    throw apiError_('FORBIDDEN', 'The group owner cannot be removed. Transfer ownership first.');
  }

  return withLock_(function () {
    deleteWhere_('GroupMembers', function (m) {
      return String(m.groupId) === String(groupId) && String(m.userId) === String(targetUserId);
    });
    logActivity_(groupId, targetUserId, 'member.removed', {});
    bumpVersion_(groupId);
    return { ok: true };
  });
};

Groups.addMemberByEmail_ = function (payload, user) {
  var groupId = requireString_(payload.groupId, 'groupId');
  var email = String(payload.email || '').trim().toLowerCase();
  Groups.assertMember_(groupId, user.userId);
  var group = Groups.groupOf_(groupId);
  if (!group) throw apiError_('NOT_FOUND', 'Group not found.');
  if (String(group.ownerId) !== String(user.userId)) {
    throw apiError_('FORBIDDEN', 'Only the group owner can add members by email.');
  }
  if (!email) throw apiError_('VALIDATION', 'Email is required.');

  return withLock_(function () {
    var target = Auth.findUserByEmail_(email);
    if (!target) {
      throw apiError_('NOT_FOUND', 'No SplitSpend account exists for ' + email + '. They need to register first.');
    }
    var existing = query_('GroupMembers', function (m) {
      return String(m.groupId) === String(groupId) && String(m.userId) === String(target.userId);
    });
    if (existing.length) {
      throw apiError_('CONFLICT', 'That user is already a member of this group.');
    }
    insert_('GroupMembers', {
      groupId: groupId, userId: target.userId, joinedAt: nowIso_(), role: 'member'
    });
    logActivity_(groupId, target.userId, 'member.added', {});
    bumpVersion_(groupId);
    return { ok: true, userId: String(target.userId) };
  });
};

Groups.regenerateInvite_ = function (payload, user) {
  var groupId = requireString_(payload.groupId, 'groupId');
  Groups.assertMember_(groupId, user.userId);
  var group = Groups.groupOf_(groupId);
  if (!group) throw apiError_('NOT_FOUND', 'Group not found.');
  if (String(group.ownerId) !== String(user.userId)) {
    throw apiError_('FORBIDDEN', 'Only the group owner can regenerate the invite code.');
  }
  return withLock_(function () {
    update_('Groups', groupId, {
      inviteCode: randomCode_(6),
      syncSecret: randomCode_(24, 'abcdefghijklmnopqrstuvwxyz0123456789')
    });
    logActivity_(groupId, user.userId, 'group.invite_reset', {});
    bumpVersion_(groupId);
    return { inviteCode: String(Groups.groupOf_(groupId).inviteCode) };
  });
};

Groups.transferOwnership_ = function (payload, user) {
  var groupId = requireString_(payload.groupId, 'groupId');
  var newOwnerId = requireString_(payload.userId, 'userId');
  var group = Groups.groupOf_(groupId);
  if (!group) throw apiError_('NOT_FOUND', 'Group not found.');
  if (String(group.ownerId) !== String(user.userId)) {
    throw apiError_('FORBIDDEN', 'Only the current owner can transfer ownership.');
  }
  if (!Groups.isMember_(groupId, newOwnerId)) {
    throw apiError_('VALIDATION', 'That user is not a member of the group.');
  }
  return withLock_(function () {
    update_('Groups', groupId, { ownerId: newOwnerId });
    // Promote target to owner role, demote self to member.
    var members = query_('GroupMembers', function (m) {
      return String(m.groupId) === String(groupId) &&
        (String(m.userId) === String(newOwnerId) || String(m.userId) === String(user.userId));
    });
    for (var i = 0; i < members.length; i++) {
      var role = String(members[i].userId) === String(newOwnerId) ? 'owner' : 'member';
      // Update role in place via sheet row scan.
      updateMemberRole_(groupId, members[i].userId, role);
    }
    logActivity_(groupId, newOwnerId, 'group.ownership_transferred', {});
    bumpVersion_(groupId);
    return { ok: true };
  });
};

function updateMemberRole_(groupId, userId, role) {
  var sheet = getSheet_('GroupMembers');
  var rows = table_('GroupMembers');
  var headers = SCHEMA.GroupMembers;
  var roleCol = headers.indexOf('role') + 1;
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].groupId) === String(groupId) && String(rows[i].userId) === String(userId)) {
      sheet.getRange(i + 2, roleCol).setValue(role);
    }
  }
  invalidateTable_('GroupMembers');
}

/** Log an activity entry (best-effort). */
function logActivity_(groupId, userId, type, message) {
  try {
    insert_('Activity', {
      groupId: groupId,
      userId: userId,
      type: type,
      message: JSON.stringify(message || {}),
      createdAt: nowIso_()
    });
  } catch (err) {
    console.error('Activity log failed: ' + err);
  }
}