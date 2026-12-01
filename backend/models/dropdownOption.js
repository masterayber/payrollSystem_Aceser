const mongoose = require("mongoose");

const dropdownSchema = new mongoose.Schema({
  designations: [String],
  departments: [String],
  itemCategories: [String],
  unitsOfMeasure: [String],
  positions: {
    type: Map,
    of: [String],
    default: {},
  },
  employmentTypes: [String],
  // Each department's head: department -> Auth id, keyed like `positions`. A department
  // with no head has no entry, and Admin never has one (the President heads it). Read
  // through utils/departmentHeads.js: an id counts only while that person is an Active
  // employee of the department.
  departmentHeads: {
    type: Map,
    of: { type: mongoose.Schema.Types.ObjectId, ref: "Auth" },
  },
});

module.exports = mongoose.model("Dropdown", dropdownSchema);
