import { createContext, useState, useEffect, useCallback } from "react";
import propTypes from "prop-types";
import API from "../api";
import {
  endSession,
  isDatabaseDownError,
  sessionEndReason,
} from "../utils/session";

const INACTIVITY_LIMIT = 60 * 60 * 1000;
const ACTIVITY_EVENTS = [
  "click",
  "mousemove",
  "keydown",
  "scroll",
  "touchstart",
];

export const UserContext = createContext();

export const UserProvider = ({ children }) => {
  const [userData, setUserData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  // The last sign-in load was answered "can't reach the database": PrivateRoute shows
  // that message instead of the page, and the sign-in is kept for a reload
  const [databaseDown, setDatabaseDown] = useState(false);
  // See as employee (SA4, utils/viewAs.js): { user, returnTo } while the main account
  // looks at an employee's own pages, else null. Kept in this tab's memory only, never
  // in storage, so a reload, a sign-out or a new sign-in ends it.
  const [viewAs, setViewAs] = useState(null);

  const startViewAs = useCallback((user, returnTo) => {
    if (!user?._id) return;
    setViewAs({ user, returnTo });
  }, []);

  const endViewAs = useCallback(() => setViewAs(null), []);

  // reason: "" (silent), "inactive", "roleChanged" or "accountInactive"
  // (see utils/session.js)
  const clearSession = useCallback((reason = "") => {
    setUserData(null);
    setViewAs(null);
    endSession(reason);
  }, []);

  const refreshLastActivity = useCallback(() => {
    if (!localStorage.getItem("token") || !localStorage.getItem("userData")) {
      return;
    }
    localStorage.setItem("lastActivity", Date.now().toString());
  }, []);

  const setInitialUserData = useCallback((user) => {
    if (!user) return;
    setViewAs(null);
    setUserData(user);
    localStorage.setItem("userData", JSON.stringify(user));
    localStorage.setItem("lastActivity", Date.now().toString());
  }, []);

  const refreshUserData = useCallback(async () => {
    const token = localStorage.getItem("token");
    if (!token) {
      setLoading(false);
      return;
    }

    try {
      setIsRefreshing(true);
      const response = await API.get("/api/auth/me");
      const user = response.data.user;
      setDatabaseDown(false);

      // The whole user from the server, so mustChangePassword (sent by login and /me)
      // stays in userData
      if (user) {
        setUserData(user);
        localStorage.setItem("userData", JSON.stringify(user));
        localStorage.setItem("lastActivity", Date.now().toString());
      }
      return true;
    } catch (error) {
      console.error("Error refreshing user data:", error);
      // The database is down: keep the token, so a reload works once it is back
      if (isDatabaseDownError(error)) {
        setDatabaseDown(true);
        return false;
      }
      // The API interceptor normally handles ROLE_CHANGED and ACCOUNT_INACTIVE first
      // (and this catch is not reached); this keeps their messages if it ever gets here.
      clearSession(sessionEndReason(error));
      return false;
    } finally {
      setIsRefreshing(false);
      setLoading(false);
    }
  }, [clearSession]);

  const refreshDataSection = useCallback(
    async (sections = ["attendance", "leaveRequests", "overtimeRequests"]) => {
      const token = localStorage.getItem("token");
      if (!token || !userData?._id) return;

      try {
        setIsRefreshing(true);
        const response = await API.get("/api/auth/me");
        const freshData = response.data.user;

        setUserData((prev) => {
          if (!prev) return prev;
          const updated = { ...prev };

          sections.forEach((section) => {
            if (freshData[section] !== undefined) {
              updated[section] = freshData[section];
            }
          });

          localStorage.setItem("userData", JSON.stringify(updated));
          return updated;
        });

        return true;
      } catch (error) {
        console.error("Error refreshing data section:", error);
        return false;
      } finally {
        setIsRefreshing(false);
      }
    },
    [userData?._id],
  );

  const updateUserDataLocally = useCallback((updates) => {
    setUserData((prev) => {
      if (!prev) return prev;
      const updated = { ...prev, ...updates };
      localStorage.setItem("userData", JSON.stringify(updated));
      return updated;
    });
  }, []);

  useEffect(() => {
    const token = localStorage.getItem("token");
    const lastActivity = Number(localStorage.getItem("lastActivity"));

    if (!token) {
      localStorage.removeItem("userData");
      localStorage.removeItem("lastActivity");
      setUserData(null);
      setLoading(false);
      return;
    }

    const storedUser = localStorage.getItem("userData");
    if (storedUser) {
      try {
        setUserData(JSON.parse(storedUser));
      } catch (error) {
        console.error("Invalid cached user data:", error);
        localStorage.removeItem("userData");
      }
    }

    if (!lastActivity || Date.now() - lastActivity > INACTIVITY_LIMIT) {
      clearSession("inactive");
      return;
    }

    refreshUserData();
  }, [clearSession, refreshUserData]);

  useEffect(() => {
    const handleActivity = () => {
      if (!userData) return;
      refreshLastActivity();
    };

    ACTIVITY_EVENTS.forEach((eventName) => {
      document.addEventListener(eventName, handleActivity);
    });

    return () => {
      ACTIVITY_EVENTS.forEach((eventName) => {
        document.removeEventListener(eventName, handleActivity);
      });
    };
  }, [refreshLastActivity, userData]);

  useEffect(() => {
    const intervalId = setInterval(() => {
      const lastActivity = Number(localStorage.getItem("lastActivity"));
      const token = localStorage.getItem("token");

      if (!token) {
        return;
      }

      if (!lastActivity || Date.now() - lastActivity > INACTIVITY_LIMIT) {
        clearSession("inactive");
      }
    }, 60 * 1000);

    return () => clearInterval(intervalId);
  }, [clearSession]);

  const updateUserProfilePhoto = (newProfilePhoto) => {
    setUserData((prev) => {
      if (!prev) return null;
      const updatedUser = { ...prev, profilePhoto: newProfilePhoto };
      localStorage.setItem("userData", JSON.stringify(updatedUser));
      return updatedUser;
    });
  };

  return (
    <UserContext.Provider
      value={{
        userData,
        setUserData,
        setInitialUserData,
        refreshUserData,
        refreshDataSection,
        updateUserDataLocally,
        clearSession,
        loading,
        isRefreshing,
        databaseDown,
        updateUserProfilePhoto,
        viewAs,
        startViewAs,
        endViewAs,
      }}
    >
      {children}
    </UserContext.Provider>
  );
};

UserProvider.propTypes = {
  children: propTypes.node.isRequired,
};
