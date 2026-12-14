import PropTypes from "prop-types";
import {
  PAY_AWAITING_LABEL,
  PAY_NOT_SET_LABEL,
} from "../../utils/payVisibility";
import "./Restricted.css";

// "Pay needs an update" on the Employees list and the Employee Profile; with `awaiting`,
// "Pay awaiting approval" while a first basic salary waits for approval (PR C5). The
// caller decides when to show it (isPayNotSet, isPayAwaiting), so it never appears for
// hidden pay.
const PayNotSetBadge = ({ awaiting = false }) => (
  <span
    className="pay-not-set-badge"
    title={
      awaiting
        ? "A first basic pay was sent and waits for approval."
        : "Set this employee's basic pay on the Basic pay card of their profile."
    }
  >
    {awaiting ? PAY_AWAITING_LABEL : PAY_NOT_SET_LABEL}
  </span>
);

PayNotSetBadge.propTypes = {
  awaiting: PropTypes.bool,
};

export default PayNotSetBadge;
