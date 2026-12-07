const express = require("express");
const router = express.Router();
const Dropdown = require("../models/dropdownOption");
const {
  requireAdmin,
  requireAdminPage,
} = require("../middleware/accessMiddleware");
const {
  isReservedDropdownValue,
  normalize,
} = require("../utils/logisticsAccess");
const { findDuplicate, positionsIn } = require("../utils/dropdownValues");
const {
  PROTECTED_DEPARTMENTS,
  PROTECTED_POSITIONS,
} = require("../config/approvals");
const {
  RESERVED_DEPARTMENTS,
  RESERVED_POSITIONS,
} = require("../config/logistics");
const {
  MESSAGES,
  isApprovalValue,
  isBoardDepartment,
  canStoreHead,
  storedHeadId,
  candidatesFor,
  headOf,
  headRows,
  moveHeadSlot,
  activeEmployees,
  renameEmployeesDepartment,
} = require("../utils/departmentHeads");
const { findVisibleUser } = require("../utils/hiddenAccounts");
const { lockRefusal } = require("../utils/payChange");
const {
  loadLockFacts,
  saveOwnPaySkips,
} = require("../utils/payChangeRecords");
const {
  OWN_RECORD_MESSAGE,
  isOwnLinkedEmployee,
} = require("../utils/linkedEmployee");
const { emitToUsers } = require("../utils/realtime");
const { logActivity } = require("../middleware/activityLog");

const allowedFields = [
  "designations",
  "departments",
  "employmentTypes",
  "itemCategories",
  "unitsOfMeasure",
];

function isValidField(field) {
  return allowedFields.includes(field);
}

// Who may change a list. Reading stays open to any Admin (the Add and Edit Employee
// forms need it). The Logistics lists are edited from Logistics > Setup
// ("logistics-setup" tick); the others and the positions from Settings > Manage
// ("settings-manage" tick). The Super Admin always passes.
const LOGISTICS_LIST_FIELDS = ["itemCategories", "unitsOfMeasure"];
const requireListEditor = requireAdminPage((req) =>
  LOGISTICS_LIST_FIELDS.includes(req.params.field)
    ? "logistics-setup"
    : "settings-manage",
);
const requireManageSettings = requireAdminPage("settings-manage");

// A change to a list: who may make it, then an entry in the activity log
const changesList = (action) => [requireListEditor, logActivity(action)];

// Plain-English names for the dropdown fields, for messages shown on screen
const fieldLabels = {
  departments: "departments",
  positions: "positions",
  designations: "designations",
  employmentTypes: "employment types",
  gender: "gender",
  itemCategories: "item categories",
  unitsOfMeasure: "units of measure",
};

const fieldLabel = (field) => fieldLabels[field] || field;

// Values that differ only in capitals or outer spaces count as the same value
const duplicateMessage = (stored, field) =>
  `${stored} already exists in ${fieldLabel(field)}`;

// The Logistics module reads its roles from these dropdown values, so removing
// or renaming one would silently strip people of their rights.
const reservedMessage = (value) =>
  `"${String(value).trim()}" is used by the Logistics module and can't be removed or renamed.`;

// Why a value can't be removed or renamed, or null: the Logistics module's values, then
// the pay change approvals' own list ("Board", "Vice President", "President")
const protectedRefusal = (kind, value) => {
  if (isReservedDropdownValue(kind, value)) return reservedMessage(value);
  if (isApprovalValue(kind, value)) return MESSAGES.protectedValue(value);
  return null;
};

// A rename that only changes case or spacing keeps the value matching, so it may pass
const renameRefusal = (kind, oldOption, newOption) =>
  normalize(oldOption) === normalize(newOption)
    ? null
    : protectedRefusal(kind, oldOption);

// For deleting a department: the refusal for a protected position it still holds, if any
// (a Logistics position is named first)
const heldPositionRefusal = (dropdown, department) => {
  const positions = positionsIn(dropdown, department);
  const held =
    positions.find((position) =>
      isReservedDropdownValue("positions", position),
    ) ?? positions.find((position) => isApprovalValue("positions", position));
  return held === undefined ? null : protectedRefusal("positions", held);
};

// `lists` joined in order, without a value that repeats one before it (ignoring capitals
// and outer spaces, like normalize)
const joinLists = (...lists) => {
  const seen = new Set();
  return lists.flat().filter((value) => {
    const key = normalize(value);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

// The values protectedRefusal always refuses to remove or rename: the pay change
// approvals' own (config/approvals.js), then the Logistics module's (config/logistics.js).
// Settings > Manage shows these rows with a lock in place of the pencil and bin.
const LOCKED = {
  departments: joinLists(PROTECTED_DEPARTMENTS, RESERVED_DEPARTMENTS),
  positions: joinLists(PROTECTED_POSITIONS, RESERVED_POSITIONS),
};

// Route for fetching dropdown options: the Dropdown document as stored, plus `locked`
// ({ departments, positions }). No document answers null, as before.
router.get("/", requireAdmin, async (req, res) => {
  try {
    const dropdownOptions = await Dropdown.findOne();
    res.json(
      dropdownOptions
        ? { ...dropdownOptions.toJSON(), locked: LOCKED }
        : dropdownOptions,
    );
  } catch (error) {
    res.status(500).json({ message: "Failed to fetch dropdown options" });
  }
});

// Department heads (utils/departmentHeads.js). These routes stay above the
// "/:field/..." routes, which would otherwise take a department named "edit".

// One row per department: its head, and who may be picked. Any Admin may read it.
router.get("/department-heads", requireAdmin, async (req, res) => {
  try {
    const [dropdown, people] = await Promise.all([
      Dropdown.findOne().lean(),
      activeEmployees(),
    ]);
    res.json({ heads: headRows(dropdown, people) });
  } catch (error) {
    console.error("Error fetching department heads:", error);
    res.status(500).json({ message: "Failed to fetch department heads" });
  }
});

// Sets a department's head ({ userId }) or removes it ({ userId: null }). An Admin can't
// make its own linked employee a head, or replace or remove it as one.
// Pay changes (utils/payChange.js): the HR head can't be removed with nobody picked in
// their place while pay changes wait on the HR head step (rule 23, 409). Picking another
// head is allowed: the waiting requests move to the new head (decision 1), since who
// holds a step is worked out each time. A request of the new head's own that waits on
// that step has it passed over ("own pay"), saved at once (saveOwnPaySkips).
router.put(
  "/department-heads/:department",
  requireManageSettings,
  logActivity((req) =>
    req.body.userId === null ? "head.remove" : "head.set",
  ),
  async (req, res) => {
    const { userId } = req.body;

    try {
      const dropdown = await Dropdown.findOne().lean();
      const department = findDuplicate(
        dropdown?.departments,
        req.params.department,
      );
      if (department === null) {
        return res.status(404).json({ message: MESSAGES.departmentNotFound });
      }
      if (isBoardDepartment(department)) {
        return res.status(400).json({ message: MESSAGES.boardDepartment });
      }
      if (!canStoreHead(department)) {
        return res.status(400).json({ message: MESSAGES.badName(department) });
      }
      const removing = userId === null;
      if (!removing && (typeof userId !== "string" || userId === "")) {
        return res.status(400).json({ message: MESSAGES.pick(department) });
      }

      const storedId = storedHeadId(dropdown, department);
      if (
        isOwnLinkedEmployee(req.currentUser, userId) ||
        isOwnLinkedEmployee(req.currentUser, storedId)
      ) {
        return res
          .status(403)
          .json({ message: OWN_RECORD_MESSAGE, code: "OWN_EMPLOYEE_RECORD" });
      }

      const slot = `departmentHeads.${department}`;
      let update;
      let message;
      if (removing) {
        if (storedId === null) {
          return res
            .status(409)
            .json({ message: MESSAGES.noHead(department) });
        }
        const lock = lockRefusal(await loadLockFacts(storedId), {
          removedFrom: department,
        });
        if (lock) {
          return res.status(lock.status).json({ message: lock.error });
        }
        update = { $unset: { [slot]: "" } };
        message = MESSAGES.removed(department);
      } else {
        // A Super Admin or Admin account is hidden: answered as missing
        const visible = await findVisibleUser(userId);
        if (!visible) {
          return res.status(404).json({ message: MESSAGES.employeeNotFound });
        }
        const people = await activeEmployees();
        const picked = candidatesFor(department, people).find(
          (person) => String(person.userId) === String(visible._id),
        );
        if (!picked) {
          return res.status(400).json({ message: MESSAGES.pick(department) });
        }
        if (headOf(dropdown, department, people) === picked) {
          return res.status(409).json({
            message: MESSAGES.alreadyHead(picked.name, department),
          });
        }
        update = { $set: { [slot]: picked.userId } };
        message = MESSAGES.set(picked.name, department);
      }

      // Only while the department is still on the list, under this name
      const updated = await Dropdown.findOneAndUpdate(
        { _id: dropdown._id, departments: department },
        update,
        { new: true },
      ).lean();
      if (!updated) {
        return res.status(404).json({ message: MESSAGES.departmentNotFound });
      }

      res.locals.activity = {
        targetId: removing ? storedId : userId,
        note: department,
      };
      // The head is saved; a failure here only leaves the skip to be worked out each
      // time, as before
      if (!removing) {
        await saveOwnPaySkips().catch((err) =>
          console.error("The pay change steps could not be updated:", err),
        );
      }
      res.json({ message, heads: headRows(updated, await activeEmployees()) });
    } catch (error) {
      console.error("Error saving department head:", error);
      res.status(500).json({ message: "Failed to save the department head" });
    }
  },
);

// ADD Option Route
router.post("/:field/add", changesList("list.add"), async (req, res) => {
  const { field } = req.params;
  const option = String(req.body.option ?? "").trim();

  if (!isValidField(field)) {
    return res.status(400).json({ message: "Invalid dropdown field" });
  }

  if (!option) {
    return res.status(400).json({ message: "Option is required" });
  }

  try {
    let dropdownDoc = await Dropdown.findOne({});

    if (!dropdownDoc) {
      const initialData = {
        designations: [],
        departments: [],
        employmentTypes: [],
        itemCategories: [],
        unitsOfMeasure: [],
        positions: {},
      };

      initialData[field] = [option];

      if (field === "departments") {
        initialData.positions[option] = [];
      }

      dropdownDoc = await Dropdown.create(initialData);
      return res.json(dropdownDoc);
    }

    if (!dropdownDoc[field]) {
      dropdownDoc[field] = [];
    }

    const existing = findDuplicate(dropdownDoc[field], option);
    if (existing !== null) {
      return res
        .status(409)
        .json({ message: duplicateMessage(existing, field) });
    }

    let update = { $addToSet: { [field]: option } };

    // check if adding a department, also initiate positions[option] as an empty array
    if (field === "departments") {
      if (!dropdownDoc.positions) {
        update.$set = {
          positions: { [option]: [] },
        };
      } else {
        update.$set = { [`positions.${option}`]: [] };
      }
    }

    const updated = await Dropdown.findOneAndUpdate({}, update, { new: true });

    res.json(updated);
  } catch (error) {
    res.status(500).json({ message: "Error updating department list" });
  }
});

// EDIT Option Route
router.put("/:field/edit", changesList("list.rename"), async (req, res) => {
  const { field } = req.params;
  const { oldOption } = req.body;
  const newOption = String(req.body.newOption ?? "").trim();

  if (!isValidField(field)) {
    return res.status(400).json({ message: "Invalid dropdown field" });
  }

  if (!oldOption || !newOption) {
    return res
      .status(400)
      .json({ message: "Both old and new values are required" });
  }

  const refusal = renameRefusal(field, oldOption, newOption);
  if (refusal) {
    return res.status(409).json({ message: refusal });
  }

  try {
    const dropdown = await Dropdown.findOne();
    if (!dropdown || !dropdown[field]) {
      return res
        .status(404)
        .json({ message: `Field '${fieldLabel(field)}' not found` });
    }

    const index = dropdown[field].indexOf(oldOption);
    if (index === -1) {
      return res.status(404).json({ message: "Old option not found" });
    }

    // Checked before any write; the value's own entry is skipped so a
    // case-only rename of itself still passes
    const clash = findDuplicate(dropdown[field], newOption, index);
    if (clash !== null) {
      return res.status(409).json({ message: duplicateMessage(clash, field) });
    }

    dropdown[field][index] = newOption;

    let renamedIds = [];
    if (field === "departments" && oldOption !== newOption) {
      // A department's positions and head are keyed by its name, so they move with it
      if (dropdown.positions?.has(oldOption)) {
        const moved = positionsIn(dropdown, oldOption);
        dropdown.positions.delete(oldOption);
        dropdown.positions.set(newOption, moved);
      }
      moveHeadSlot(dropdown, oldOption, newOption);

      // And so do its employees. The list is checked before the first write and saved
      // last: if a write fails, the old name is still there and the rename can be
      // done again.
      await dropdown.validate();
      renamedIds = await renameEmployeesDepartment(oldOption, newOption);
    }

    await dropdown.save();

    // A changed department changes the person's logistics roles
    if (renamedIds.length > 0) {
      emitToUsers(renamedIds, "access.changed", { reason: "jobDescription" });
    }

    res.json(dropdown);
  } catch (error) {
    res.status(500).json({ message: "Internal Server Error" });
  }
});

// DELETE Option Route
router.delete("/:field/delete", changesList("list.remove"), async (req, res) => {
  const { field } = req.params;
  const { option } = req.body;

  if (!isValidField(field)) {
    return res.status(400).json({ message: "Invalid dropdown field" });
  }

  if (!option) {
    return res.status(400).json({ message: "Option is required for deletion." });
  }

  try {
    if (field === "departments") {
      const current = await Dropdown.findOne().lean();
      const refusal =
        protectedRefusal("departments", option) ||
        heldPositionRefusal(current, option);
      if (refusal) {
        return res.status(409).json({ message: refusal });
      }
    }

    let update = { $pull: { [field]: option } };

    if (field === "departments") {
      update.$unset = {
        [`positions.${option}`]: "",
        [`departmentHeads.${option}`]: "",
      };
    }

    const updatedDoc = await Dropdown.findOneAndUpdate({}, update, {
      new: true,
    });

    if (!updatedDoc) {
      return res.status(404).json({ message: "Dropdown option not found" });
    }

    res.status(200).json({
      message: `${option} has been deleted successfully.`,
      updatedList: updatedDoc[field],
    });
  } catch (error) {
    console.error("Error deleting dropdown option:", error);
    res.status(500).json({ message: "Internal Server Error" });
  }
});

// Route to FETCH department positions
router.get("/positions/:department", requireAdmin, async (req, res) => {
  const { department } = req.params;

  try {
    const dropdown = await Dropdown.findOne().lean();
    const known =
      (dropdown?.departments || []).includes(department) ||
      Object.hasOwn(dropdown?.positions || {}, department);
    if (!known) {
      return res
        .status(404)
        .json({ message: `Department '${department}' not found` });
    }

    res.json(positionsIn(dropdown, department));
  } catch (error) {
    console.error("Internal Server Error:", error);
    res.status(500).json({ message: "Error fetching positions" });
  }
});

// Route to ADD position at department
router.post(
  "/positions/:department/add",
  requireManageSettings,
  logActivity("list.add"),
  async (req, res) => {
    const { department } = req.params;
    const option = String(req.body.option ?? "").trim();

    console.log("Adding position:", option, "to department:", department);

    if (!option || !department) {
      return res
        .status(400)
        .json({ message: "Option and department are required" });
    }

    try {
      const current = await Dropdown.findOne().lean();
      if (!current) {
        return res.status(404).json({ message: "Dropdown document not found" });
      }

      // Only this department's positions count; another department may hold
      // the same title
      const existing = findDuplicate(positionsIn(current, department), option);
      if (existing !== null) {
        return res
          .status(409)
          .json({ message: duplicateMessage(existing, "positions") });
      }

      const update = {
        $addToSet: { [`positions.${department}`]: option },
      };
      const updated = await Dropdown.findOneAndUpdate({}, update, { new: true });

      if (!updated) {
        return res.status(404).json({ message: "Dropdown document not found" });
      }

      res.json({
        message: `Position '${option}' added to department '${department}'`,
        positions: positionsIn(updated, department),
      });
    } catch (error) {
      res.status(500).json({ message: "Error adding position" });
    }
  },
);

// Route to EDIT position at department
router.put(
  "/positions/:department/edit",
  requireManageSettings,
  logActivity("list.rename"),
  async (req, res) => {
    const { department } = req.params;
    const { oldOption } = req.body;
    const newOption = String(req.body.newOption ?? "").trim();

    console.log(
      `Editing position in '${department}': '${oldOption}' => '${newOption}'`,
    );

    // Basic Validation
    if (!oldOption || !newOption) {
      return res.status(400).json({
        message: "Old option and new option are required",
      });
    }

    const refusal = renameRefusal("positions", oldOption, newOption);
    if (refusal) {
      return res.status(409).json({ message: refusal });
    }

    try {
      // fetch current doc
      const dropdown = await Dropdown.findOne().lean();
      if (!dropdown) {
        return res.status(404).json({ message: "Dropdown document not found" });
      }

      if (!dropdown.positions || !dropdown.positions[department]) {
        return res
          .status(404)
          .json({ message: `Department '${department}' not found` });
      }

      const index = dropdown.positions[department].indexOf(oldOption);
      if (index === -1) {
        return res.status(404).json({
          message: `Old position '${oldOption}' not found in '${department}'`,
        });
      }

      const clash = findDuplicate(dropdown.positions[department], newOption, index);
      if (clash !== null) {
        return res
          .status(409)
          .json({ message: duplicateMessage(clash, "positions") });
      }

      const update = {
        $set: { [`positions.${department}.${index}`]: newOption },
      };
      const updated = await Dropdown.findOneAndUpdate({}, update, { new: true });

      res.json({
        message: `Position updated from '${oldOption}' to '${newOption}' in '${department}'`,
        positions: positionsIn(updated, department),
      });
    } catch (error) {
      console.error("Error editing position:", error);
      res.status(500).json({ message: "Error editing position" });
    }
  },
);

// Route to DELETE positions on department
router.delete(
  "/positions/:department/delete",
  requireManageSettings,
  logActivity("list.remove"),
  async (req, res) => {
    const { department } = req.params;
    const { option } = req.body;

    console.log("Deleting position:", option, "to department:", department);

    if (!option || !department) {
      return res
        .status(400)
        .json({ message: "Option and department are required" });
    }

    const refusal = protectedRefusal("positions", option);
    if (refusal) {
      return res.status(409).json({ message: refusal });
    }

    try {
      const update = {
        $pull: { [`positions.${department}`]: option },
      };
      const updated = await Dropdown.findOneAndUpdate({}, update, {
        new: true,
      });

      if (!updated) {
        return res.status(404).json({ message: "Dropdown document not found" });
      }

      res.json({
        message: `Position '${option}' deleted from department '${department}'`,
        positions: positionsIn(updated, department),
      });
    } catch (error) {
      res.status(500).json({ message: "Error deleting position" });
    }
  },
);

module.exports = router;
