import { useState, useContext } from "react";
import "../../styles/UserCSS/Calendar.css";
import CalendarComponent from "../../components/CalendarComponent/CalendarComponent";
import { UserContext } from "../../context/UserContext";
import { isWeekendKey } from "../../utils/dateFormatter";
import { manilaToday } from "../../utils/cutoff";
import { hireDateKey } from "../../utils/employees";
import { missingAbsentDays } from "../../utils/employeeCalendar";

const Calendar = () => {
  const { userData } = useContext(UserContext);
  const attendanceData = userData?.attendance || [];

  const [currentDate, setCurrentDate] = useState(new Date());

  const todayKey = manilaToday();

  // Weekdays before the start date get no Absent mark and aren't counted (the
  // account's creation date when the job description has none)
  const startKey = hireDateKey(userData);

  // Weekend rows (e.g. the On-Leave rows an approved leave writes for Sat and
  // Sun) are left out, so the totals match the calendar's weekday-only marks
  const currentMonthAttendance = attendanceData.filter((record) => {
    if (isWeekendKey(record.date)) return false;
    const recordDate = new Date(record.date + "T00:00:00");
    const recordUserId = record.userId?._id || record.userId;

    return (
      String(recordUserId) === String(userData._id) &&
      recordDate.getMonth() === currentDate.getMonth() &&
      recordDate.getFullYear() === currentDate.getFullYear()
    );
  });

  const attendanceMap = new Set(
    currentMonthAttendance.map((rec) => rec.date.split("T")[0]),
  );

  const attendanceByDate = new Map();

  currentMonthAttendance.forEach((rec) => {
    const dateKey = rec.date.split("T")[0];

    if (!attendanceByDate.has(dateKey)) {
      attendanceByDate.set(dateKey, rec.behavior);
    } else {
      const existing = attendanceByDate.get(dateKey);
      if (existing === "On-Time" && rec.behavior === "Late") {
        attendanceByDate.set(dateKey, "Late");
      }
    }
  });

  let onTimeDays = 0;
  let lateDays = 0;
  let onLeaveDays = 0;
  let explicitAbsentDays = 0;
  let workDays = 0;

  attendanceByDate.forEach((behavior, dateKey) => {
    if (behavior === "On-Time") onTimeDays++;
    if (behavior === "Late") lateDays++;
    if (behavior === "On-Leave") onLeaveDays++;
    if (behavior === "Absent") explicitAbsentDays++;

    const isPastOrToday = dateKey <= todayKey;
    const countsAsWorked = behavior !== "On-Leave" && behavior !== "Absent";

    if (isPastOrToday && countsAsWorked) {
      workDays++;
    }
  });

  const missingRecordDays = missingAbsentDays(
    currentDate.getFullYear(),
    currentDate.getMonth(),
    attendanceMap,
    startKey,
    todayKey,
  );

  const absentDays = explicitAbsentDays + missingRecordDays;

  return (
    <div className="main-content employee-calendar-page ui-v2">
      <div className="data-card-container employee-calendar-summary">
        <div className="data-card attendance-metric-card">
          <div className="message-container">
            <div className="data-title">Total days worked</div>
            <div className="data-value">{workDays}</div>
          </div>
        </div>

        <div className="data-card attendance-metric-card">
          <div className="message-container">
            <div className="data-title">Total On-Time</div>
            <div className="data-value">{onTimeDays}</div>
          </div>
        </div>

        <div className="data-card attendance-metric-card">
          <div className="message-container">
            <div className="data-title">Total Late</div>
            <div className="data-value">{lateDays}</div>
          </div>
        </div>

        <div className="data-card attendance-metric-card">
          <div className="message-container">
            <div className="data-title">Total On-Leave</div>
            <div className="data-value">{onLeaveDays}</div>
          </div>
        </div>

        <div className="data-card attendance-metric-card">
          <div className="message-container">
            <div className="data-title">Total Absent</div>
            <div className="data-value">{absentDays}</div>
          </div>
        </div>
      </div>

      <div className="table-container employee-calendar-view">
        <CalendarComponent
          attendanceData={attendanceData}
          currentDate={currentDate}
          setCurrentDate={setCurrentDate}
          userId={userData._id}
          startKey={startKey}
          todayKey={todayKey}
        />
      </div>
    </div>
  );
};

export default Calendar;
