import { useContext } from "react";
import PropTypes from "prop-types";
import { Navigate } from "react-router-dom";
import { UserContext } from "../context/UserContext";
import { HOME_PAGE, homePath, pageRole } from "../utils/roles";
import {
  CHANGE_PASSWORD_PATH,
  DATABASE_DOWN_MESSAGE,
  endSession,
} from "../utils/session";
import { VIEW_AS_HOME, viewAsRoute } from "../utils/viewAs";
import PageLoading from "./PageLoading/PageLoading";

const INACTIVITY_LIMIT = 60 * 60 * 1000;

const PrivateRoute = ({ children, allowedRoles, pageKey }) => {
  const {
    userData,
    clearSession,
    loading,
    databaseDown,
    viewAs,
    restoringViewAs,
  } = useContext(UserContext);
  const token = localStorage.getItem("token");
  const lastActivity = Number(localStorage.getItem("lastActivity"));

  // Also while a reload reads the seen person again (See as employee), so /filing is
  // not sent to the Admin Dashboard first
  if (loading || restoringViewAs) {
    return <PageLoading />;
  }

  // The account could not be loaded because the database is down: say so, and keep the
  // sign-in so a reload opens the page once it is back
  if (databaseDown && token) {
    return <PageLoading message={DATABASE_DOWN_MESSAGE} />;
  }

  // Idle too long: end the session; the sign-in page shows the inactivity message
  if (token && lastActivity && Date.now() - lastActivity > INACTIVITY_LIMIT) {
    if (typeof clearSession === "function") {
      clearSession("inactive");
    } else {
      endSession("inactive");
    }
    return <Navigate to="/" replace />;
  }

  if (!token || !userData) {
    return <Navigate to="/" replace />;
  }

  // Still on a temporary password: nothing else opens until it is changed
  if (userData.mustChangePassword) {
    return <Navigate to={CHANGE_PASSWORD_PATH} replace />;
  }

  // See as employee (SA4): while the main account looks at someone, the six employee
  // pages open (as far as that person's own page access lets them); every other route
  // keeps the rules below
  const seen = viewAsRoute(userData, viewAs, allowedRoles, pageKey);
  if (seen === "allow") return children;
  if (seen === "home") return <Navigate to={VIEW_AS_HOME} replace />;

  // Super Admin uses the Admin pages, so routes only ever list "Admin"
  const role = pageRole(userData.role);

  // Signed in, but this route is for another role: go home, not to log in again
  if (!allowedRoles.includes(role)) {
    return <Navigate to={homePath(userData.role)} replace />;
  }

  // Per-user page access set by an admin. This only decides what the UI shows; the
  // server still has to enforce it on the API (see requirePage in accessMiddleware).
  const homePage = HOME_PAGE[role];
  if (
    pageKey &&
    pageKey !== homePage &&
    Array.isArray(userData.allowedPages) &&
    !userData.allowedPages.includes(pageKey)
  ) {
    return <Navigate to={`/${homePage}`} replace />;
  }

  return children;
};

PrivateRoute.propTypes = {
  children: PropTypes.node,
  allowedRoles: PropTypes.arrayOf(PropTypes.string).isRequired,
  pageKey: PropTypes.string,
};

export default PrivateRoute;
