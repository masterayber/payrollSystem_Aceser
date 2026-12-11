import PropTypes from "prop-types";

// Full-page wait while the signed-in account loads (PrivateRoute and the Set your
// password screen): a white spinning ring with "Loading..." under it, on the blue
// page. The style is .page-loading in index.css.
// With a `message` (the account could not be loaded, e.g. the database is down) the
// ring is left out and the message is shown and read out in its place.
const PageLoading = ({ message }) =>
  message ? (
    <div className="page-loading" role="alert">
      <span className="page-loading-text">{message}</span>
    </div>
  ) : (
    <div
      className="page-loading"
      role="status"
      aria-live="polite"
      aria-label="Loading"
    >
      <span className="page-loading-spinner" aria-hidden="true" />
      <span className="page-loading-text" aria-hidden="true">
        Loading...
      </span>
    </div>
  );

PageLoading.propTypes = {
  message: PropTypes.string,
};

export default PageLoading;
