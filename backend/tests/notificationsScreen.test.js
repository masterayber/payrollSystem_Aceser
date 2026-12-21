// The rules behind the notification bell's screens (plan "notification bell",
// 2026-12-18, PR N2; frontend/src/utils/notifications.js): the red circle's words, what
// a screen reader hears, the Manila time of an update, the "seen" time sent on opening
// the panel, the badge after it, reading the server's reply safely, and the tab
// Approvals and Pay Changes open on from the address (choice i). The server's rows and
// routes are proved in notifications.test.js and notificationsApi.test.js; here the
// server's own links are checked to open a tab the pages accept.
import {
  BELL_TEXT,
  EMPTY_BELL,
  REFRESH_MS,
  approvalsTabFromAddress,
  approvalsTabKeys,
  badgeText,
  bellLabel,
  countOf,
  hasUnread,
  manilaTimeText,
  markedSeen,
  payChangesTabFromAddress,
  readBell,
  safeLink,
  seenUpTo,
  tabFromAddress,
  waitingTotal,
} from "../../frontend/src/utils/notifications";
import { APPROVAL_TABS } from "../../frontend/src/utils/filingApprovals";
import { PAY_TAB } from "../../frontend/src/utils/payChange";
import { PAGE_TABS } from "../../frontend/src/utils/payChangesPage";

const { LINKS } = require("../utils/notifications");

const EMPLOYEE = { role: "Employee" };
const PAY_HOLDER = { role: "Employee", decidesPay: true };
const ADMIN = { role: "Admin" };
const MAIN = { role: "Super Admin" };

describe("the red circle (decision 7)", () => {
  test("no circle at 0, or at a missing or bad number", () => {
    [0, null, undefined, NaN, -3, "3", "", Infinity, {}, []].forEach((badge) => {
      expect(badgeText(badge)).toBe("");
    });
  });

  test("1 to 9 show as they are", () => {
    for (let n = 1; n <= 9; n += 1) expect(badgeText(n)).toBe(String(n));
  });

  test("10 and above show 9+", () => {
    [10, 12, 99, 1000].forEach((badge) => expect(badgeText(badge)).toBe("9+"));
  });

  test("a part number is read as the whole number under it", () => {
    expect(badgeText(2.7)).toBe("2");
    expect(badgeText(0.4)).toBe("");
  });

  test("the bell's label for a screen reader", () => {
    expect(bellLabel(3)).toBe("Notifications, 3 new");
    expect(bellLabel(12)).toBe("Notifications, 9+ new");
    expect(bellLabel(0)).toBe("Notifications");
    expect(bellLabel(null)).toBe("Notifications");
  });

  test("the panel's words", () => {
    expect(BELL_TEXT.waitingHeading).toBe("Waiting on you");
    expect(BELL_TEXT.updatesHeading).toBe("Updates");
    expect(BELL_TEXT.empty).toBe("Nothing waiting and no updates.");
  });

  test("the refresh is every 60 seconds (decision 4)", () => {
    expect(REFRESH_MS).toBe(60000);
  });
});

describe("Manila time words (choice f)", () => {
  test("a morning time", () => {
    expect(manilaTimeText("2026-12-18T02:42:00.000Z")).toBe("Fri Dec 18, 10:42 AM");
  });

  test("an afternoon time, from a Date", () => {
    expect(manilaTimeText(new Date("2026-12-21T05:05:00Z"))).toBe(
      "Mon Dec 21, 1:05 PM",
    );
  });

  test("a UTC time late on Dec 18 is already Dec 19 in Manila", () => {
    expect(manilaTimeText("2026-12-18T16:30:00Z")).toBe("Sat Dec 19, 12:30 AM");
  });

  test("Manila noon", () => {
    expect(manilaTimeText("2026-12-22T04:00:00Z")).toBe("Tue Dec 22, 12:00 PM");
  });

  test("a missing or bad time gives no words", () => {
    [null, undefined, "", "not a date", "2026-13-45"].forEach((at) => {
      expect(manilaTimeText(at)).toBe("");
    });
  });
});

describe("the seen time (decision 5, rule 10)", () => {
  test("the newest createdAt of the updates shown, whatever the order", () => {
    const updates = [
      { createdAt: "2026-12-18T02:42:00.000Z" },
      { createdAt: "2026-12-21T01:00:00.000Z" },
      { createdAt: "2026-12-20T09:15:00.000Z" },
    ];
    expect(seenUpTo(updates)).toBe("2026-12-21T01:00:00.000Z");
  });

  test("bad dates are skipped", () => {
    expect(
      seenUpTo([{ createdAt: "nope" }, { createdAt: "2026-12-18T02:42:00Z" }, {}]),
    ).toBe("2026-12-18T02:42:00.000Z");
  });

  test("none when the list is empty or has no good date", () => {
    expect(seenUpTo([])).toBeNull();
    expect(seenUpTo(null)).toBeNull();
    expect(seenUpTo([{ createdAt: null }, { createdAt: "x" }])).toBeNull();
  });

  test("unread is any update not read", () => {
    expect(hasUnread([{ read: true }, { read: false }])).toBe(true);
    expect(hasUnread([{ read: true }])).toBe(false);
    expect(hasUnread(undefined)).toBe(false);
  });

  test("after /seen the shown updates are read and the badge is the waiting count", () => {
    const bell = {
      waiting: [{ count: 2 }, { count: 1 }],
      updates: [
        { id: "b", createdAt: "2026-12-21T01:00:00.000Z", read: false },
        { id: "a", createdAt: "2026-12-18T02:42:00.000Z", read: false },
      ],
      badge: 5,
    };
    const after = markedSeen(bell, "2026-12-21T01:00:00.000Z", 0);
    expect(after.updates.map((row) => row.read)).toEqual([true, true]);
    expect(after.badge).toBe(3);
    // The one before is left as it was
    expect(bell.updates[0].read).toBe(false);
  });

  test("an update made after the seen time stays unread, and the server's unread counts", () => {
    const bell = {
      waiting: [],
      updates: [
        { id: "c", createdAt: "2026-12-21T03:00:00.000Z", read: false },
        { id: "b", createdAt: "2026-12-21T01:00:00.000Z", read: false },
      ],
      badge: 2,
    };
    const after = markedSeen(bell, "2026-12-21T01:00:00.000Z", 1);
    expect(after.updates.map((row) => row.read)).toEqual([false, true]);
    expect(after.badge).toBe(1);
  });

  test("the waiting count adds up the rows (bad counts are 0)", () => {
    expect(waitingTotal([{ count: 2 }, { count: "3" }, { count: 4 }])).toBe(6);
    expect(waitingTotal(null)).toBe(0);
  });
});

describe("reading the server's reply", () => {
  test("a full reply is kept as sent", () => {
    const bell = readBell({
      waiting: [
        {
          kind: "waiting.leave",
          count: 2,
          text: "2 leave requests wait for your approval",
          link: "/approvals?tab=leave",
        },
      ],
      updates: [
        {
          _id: "u1",
          kind: "filing.approved",
          text: "Your overtime on Dec 17 was approved",
          link: "/filing",
          createdAt: "2026-12-18T02:42:00.000Z",
          read: false,
        },
      ],
      unread: 1,
      badge: 3,
    });
    expect(bell).toEqual({
      waiting: [
        {
          kind: "waiting.leave",
          count: 2,
          text: "2 leave requests wait for your approval",
          link: "/approvals?tab=leave",
        },
      ],
      updates: [
        {
          id: "u1",
          kind: "filing.approved",
          text: "Your overtime on Dec 17 was approved",
          link: "/filing",
          createdAt: "2026-12-18T02:42:00.000Z",
          read: false,
        },
      ],
      badge: 3,
    });
  });

  test("a missing or broken reply is the empty bell", () => {
    [null, undefined, "", "oops", {}, { waiting: "x", updates: 3, badge: "9" }].forEach(
      (data) => {
        expect(readBell(data)).toEqual(EMPTY_BELL);
      },
    );
  });

  test("rows without words or with no count are dropped", () => {
    const bell = readBell({
      waiting: [{ count: 0, text: "0 waiting" }, { count: 1, text: "  " }, null],
      updates: [{ _id: "x", text: "" }, null],
      badge: 0,
    });
    expect(bell.waiting).toEqual([]);
    expect(bell.updates).toEqual([]);
  });

  test("only a path inside the portal is a link", () => {
    expect(safeLink("/filing")).toBe("/filing");
    expect(safeLink(" /pay-changes?tab=returned ")).toBe("/pay-changes?tab=returned");
    ["//evil.example", "https://evil.example", "javascript:alert(1)", "", null].forEach(
      (link) => expect(safeLink(link)).toBeNull(),
    );
  });

  test("counts are whole numbers above 0", () => {
    expect(countOf(4)).toBe(4);
    expect(countOf(-1)).toBe(0);
    expect(countOf("4")).toBe(0);
  });
});

describe("the tab from the address (choice i)", () => {
  test("the plain rule: a key this account has, else none", () => {
    expect(tabFromAddress("?tab=open", ["open", "decided"])).toBe("open");
    expect(tabFromAddress("?tab=nope", ["open"])).toBeNull();
    expect(tabFromAddress("", ["open"])).toBeNull();
    expect(tabFromAddress(undefined, ["open"])).toBeNull();
    expect(tabFromAddress("?tab=open", null)).toBeNull();
    expect(tabFromAddress("?other=1&tab=decided", ["decided"])).toBe("decided");
  });

  describe("Approvals", () => {
    test("Leave and Overtime for anyone with the page", () => {
      expect(approvalsTabFromAddress("?tab=leave", EMPLOYEE)).toBe("leave");
      expect(approvalsTabFromAddress("?tab=overtime", EMPLOYEE)).toBe("overtime");
    });

    test("Pay changes only for a pay step holder and the main account", () => {
      expect(approvalsTabFromAddress("?tab=pay", EMPLOYEE)).toBeNull();
      expect(approvalsTabFromAddress("?tab=pay", PAY_HOLDER)).toBe("pay");
      expect(approvalsTabFromAddress("?tab=pay", MAIN)).toBe("pay");
    });

    test("an unknown or missing tab opens the page as before (none picked)", () => {
      expect(approvalsTabFromAddress("?tab=returned", EMPLOYEE)).toBeNull();
      expect(approvalsTabFromAddress("?tab=", EMPLOYEE)).toBeNull();
      expect(approvalsTabFromAddress("", EMPLOYEE)).toBeNull();
      expect(approvalsTabFromAddress("?tab=LEAVE", EMPLOYEE)).toBeNull();
    });

    test("the keys are the page's own tabs", () => {
      expect(approvalsTabKeys(EMPLOYEE)).toEqual(APPROVAL_TABS.map((tab) => tab.key));
      expect(approvalsTabKeys(PAY_HOLDER)).toEqual([
        ...APPROVAL_TABS.map((tab) => tab.key),
        PAY_TAB.key,
      ]);
    });
  });

  describe("Pay Changes", () => {
    test("Returned to you, Open and Decided for an Admin", () => {
      expect(payChangesTabFromAddress("?tab=returned", ADMIN)).toBe(PAGE_TABS.RETURNED);
      expect(payChangesTabFromAddress("?tab=open", ADMIN)).toBe(PAGE_TABS.OPEN);
      expect(payChangesTabFromAddress("?tab=decided", ADMIN)).toBe(PAGE_TABS.DECIDED);
    });

    test("To approve only for the main account", () => {
      expect(payChangesTabFromAddress("?tab=toApprove", ADMIN)).toBeNull();
      expect(payChangesTabFromAddress("?tab=toApprove", MAIN)).toBe(PAGE_TABS.TO_APPROVE);
    });

    test("an unknown or missing tab opens the page as before (none picked)", () => {
      expect(payChangesTabFromAddress("?tab=leave", MAIN)).toBeNull();
      expect(payChangesTabFromAddress("", ADMIN)).toBeNull();
      expect(payChangesTabFromAddress("?tab=", ADMIN)).toBeNull();
    });
  });

  describe("every link the server sends opens a tab the page accepts", () => {
    const search = (link) => link.slice(link.indexOf("?"));

    test("Approvals links", () => {
      expect(approvalsTabFromAddress(search(LINKS.approvalsLeave), EMPLOYEE)).toBe(
        "leave",
      );
      expect(approvalsTabFromAddress(search(LINKS.approvalsOvertime), EMPLOYEE)).toBe(
        "overtime",
      );
      expect(approvalsTabFromAddress(search(LINKS.approvalsPay), PAY_HOLDER)).toBe(
        "pay",
      );
    });

    test("Pay Changes links", () => {
      expect(payChangesTabFromAddress(search(LINKS.payToApprove), MAIN)).toBe(
        "toApprove",
      );
      expect(payChangesTabFromAddress(search(LINKS.payReturned), ADMIN)).toBe(
        "returned",
      );
      expect(payChangesTabFromAddress(search(LINKS.payDecided), ADMIN)).toBe(
        "decided",
      );
    });

    test("every link is a path inside the portal", () => {
      Object.values(LINKS).forEach((link) => expect(safeLink(link)).toBe(link));
    });
  });
});
