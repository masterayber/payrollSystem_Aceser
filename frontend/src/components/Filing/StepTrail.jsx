import PropTypes from "prop-types";
import "../../styles/UserCSS/Approvals.css";

// The steps of an approval chain on one line that wraps:
// "✓ Ramon Domingo › Waiting: you › Vice President".
// It only places them: `steps` is [{ place, state, text, title }], already in words (for
// a leave or overtime filing: trailSteps in utils/filingApprovals.js). `state` colours
// the step: "approved", "disapproved", "yours", "waiting", "later", "stuck". `title` is
// the step's tooltip (the day it was decided: "Approved Dec 3").
// Nothing is drawn for a chain with no steps.
const StepTrail = ({ steps, label = "Approval steps" }) => {
  if (!Array.isArray(steps) || steps.length === 0) return null;

  return (
    <ol className="step-trail" aria-label={label}>
      {steps.map((step, index) => (
        <li
          key={step.place}
          className="step-trail-step"
          data-state={step.state}
        >
          {index > 0 && (
            <span className="step-trail-separator" aria-hidden="true">
              {" › "}
            </span>
          )}
          <span className="step-trail-text" title={step.title || undefined}>
            {step.text}
          </span>
        </li>
      ))}
    </ol>
  );
};

StepTrail.propTypes = {
  steps: PropTypes.arrayOf(
    PropTypes.shape({
      place: PropTypes.number.isRequired,
      state: PropTypes.string,
      text: PropTypes.string.isRequired,
      title: PropTypes.string,
    }),
  ),
  label: PropTypes.string,
};

export default StepTrail;
