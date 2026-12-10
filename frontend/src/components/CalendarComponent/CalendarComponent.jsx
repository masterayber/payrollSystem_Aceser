import { useState } from "react";
import PropTypes from "prop-types";
import { IconChevronLeft, IconChevronRight } from "@tabler/icons-react";
import { isWeekendKey } from "../../utils/dateFormatter";
import { holidayDayLabel, holidaysByDate } from "../../utils/holidays";
import { manilaToday } from "../../utils/cutoff";
import { countsAsAbsent } from "../../utils/employeeCalendar";
import "./CalendarComponent.css";

const CalendarComponent = ({
  attendanceData = [],
  currentDate: currentDateProp,
  setCurrentDate: setCurrentDateProp,
  userId,
  isAdmin = false,
  // Optional: the list from GET /api/holidays. When given, a holiday day gets the
  // calendar-holiday mark and its label adds the holiday's name and type; without it the
  // grid is exactly as before.
  holidays,
  // Optional (the employee Calendar): the start date and today as "YYYY-MM-DD". A
  // weekday with no record before the start date gets no Absent mark; without a start
  // date every past weekday with no record is Absent, as before.
  startKey = "",
  todayKey,
}) => {
  const [selectedDay, setSelectedDay] = useState(null);
  const [internalDate, setInternalDate] = useState(new Date());

  const currentDate = currentDateProp || internalDate;
  const setCurrentDate = setCurrentDateProp || setInternalDate;

  const changeMonth = (offset) => {
    setCurrentDate((prevDate) => {
      const dateToUse = prevDate || new Date();
      const newDate = new Date(
        dateToUse.getFullYear(),
        dateToUse.getMonth() + offset,
        1,
      );
      return newDate;
    });
  };

  const getMonthDays = (year, month) => {
    const firstDay = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();

    let daysArray = [];
    let week = Array(firstDay).fill(null);

    for (let day = 1; day <= daysInMonth; day++) {
      week.push(day);
      if (week.length === 7 || day === daysInMonth) {
        daysArray.push(week);
        week = [];
      }
    }

    return daysArray;
  };

  const getAttendanceStatus = (day) => {
    if (!userId || isAdmin) return null;

    const dateStr = `${currentDate.getFullYear()}-${String(
      currentDate.getMonth() + 1,
    ).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

    // Saturdays and Sundays get no mark, even when a row exists (an approved
    // leave writes an On-Leave row for every day in its range)
    if (isWeekendKey(dateStr)) return null;

    const attendance = attendanceData.find((record) => {
      const recordDate = record.date.split("T")[0];
      const [y, m] = recordDate.split("-").map(Number);
      const recordUserId = record.userId?._id || record.userId;
      return (
        String(recordUserId) === String(userId) &&
        y === currentDate.getFullYear() &&
        m === currentDate.getMonth() + 1 &&
        recordDate === dateStr
      );
    });

    if (attendance) return attendance.behavior;

    if (countsAsAbsent(dateStr, startKey, todayKey || manilaToday())) {
      return "Absent";
    }

    return null;
  };

  const getDayBadge = (day) => {
    const attendanceStatus = getAttendanceStatus(day);
    if (attendanceStatus === "On-Time") return "present";
    if (attendanceStatus === "Late") return "late";
    if (attendanceStatus === "Absent") return "absent";
    if (attendanceStatus === "Early-Out") return "early-out";
    if (attendanceStatus === "Half-Day") return "half-day";
    if (attendanceStatus === "On-Leave") return "leave";

    return null;
  };

  const showHolidays = Array.isArray(holidays);
  const holidayByKey = showHolidays ? holidaysByDate(holidays) : {};

  // The grid day's "YYYY-MM-DD" key, compared as a string with the holidays' keys
  const dayKey = (day) =>
    `${currentDate.getFullYear()}-${String(currentDate.getMonth() + 1).padStart(
      2,
      "0",
    )}-${String(day).padStart(2, "0")}`;

  const monthDays = getMonthDays(
    currentDate.getFullYear(),
    currentDate.getMonth(),
  );
  const today = new Date().getDate();
  const isCurrentMonth =
    currentDate.getFullYear() === new Date().getFullYear() &&
    currentDate.getMonth() === new Date().getMonth();

  return (
    <div className="calendar-container">
      <div className="calendar-header">
        <span>
          {currentDate.toLocaleDateString("en-US", {
            month: "long",
            year: "numeric",
          })}
        </span>
        <div className="calendar-navigate">
          <button
            type="button"
            onClick={() => changeMonth(-1)}
            className="calendar-button"
            aria-label="Previous month"
          >
            <IconChevronLeft
              stroke={2}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </button>
          <button
            type="button"
            onClick={() => changeMonth(1)}
            className="calendar-button"
            aria-label="Next month"
          >
            <IconChevronRight
              stroke={2}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </button>
        </div>
      </div>
      <table className="calendar-table" aria-label="Attendance calendar">
        <thead>
          <tr>
            {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day) => (
              <th key={day} scope="col">
                {day}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {monthDays.map((week, index) => (
            <tr key={index}>
              {week.map((day, idx) => {
                const dayBadge = day ? getDayBadge(day) : null;
                const holiday =
                  day && showHolidays ? holidayByKey[dayKey(day)] : null;
                const holidayLabel = holiday
                  ? holidayDayLabel(dayKey(day), holiday)
                  : "";

                return (
                  <td
                    key={idx}
                    className={[
                      day && isCurrentMonth && day === today ? "today" : "",
                      day && day === selectedDay ? "selected" : "",
                      day && dayBadge ? `attendance-${dayBadge}` : "",
                      holiday ? "calendar-holiday" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                  >
                    <button
                      type="button"
                      className="calendar-day-button"
                      onClick={() => day && setSelectedDay(day)}
                      disabled={!day}
                      aria-pressed={day ? day === selectedDay : undefined}
                      title={holidayLabel || undefined}
                      aria-label={
                        holidayLabel ||
                        (day
                          ? new Date(
                              currentDate.getFullYear(),
                              currentDate.getMonth(),
                              day,
                            ).toLocaleDateString("en-US", {
                              weekday: "long",
                              month: "long",
                              day: "numeric",
                              year: "numeric",
                            })
                          : undefined)
                      }
                    >
                      <span className="day-content">
                        {day || ""}
                        {day && dayBadge && (
                          <span
                            className={`day-badge badge-${dayBadge}`}
                            aria-hidden="true"
                          ></span>
                        )}
                        {holiday && (
                          <span
                            className="calendar-holiday-mark"
                            aria-hidden="true"
                          ></span>
                        )}
                      </span>
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>

      {isAdmin && showHolidays && (
        <div className="calendar-legend">
          <div className="legend-item">
            <div className="legend-badge holiday"></div>
            <span>Holiday</span>
          </div>
        </div>
      )}

      {!isAdmin && (
        <div className="calendar-legend">
          <div className="legend-item">
            <div className="legend-badge present"></div>
            <span>Present</span>
          </div>
          <div className="legend-item">
            <div className="legend-badge late"></div>
            <span>Late</span>
          </div>
          <div className="legend-item">
            <div className="legend-badge absent"></div>
            <span>Absent</span>
          </div>
          <div className="legend-item">
            <div className="legend-badge leave"></div>
            <span>Leave</span>
          </div>
          <div className="legend-item">
            <div className="legend-badge half-day"></div>
            <span>Half-Day</span>
          </div>
          <div className="legend-item">
            <div className="legend-badge early-out"></div>
            <span>Early-Out</span>
          </div>
        </div>
      )}
    </div>
  );
};

export default CalendarComponent;

CalendarComponent.propTypes = {
  attendanceData: PropTypes.array,
  currentDate: PropTypes.instanceOf(Date),
  setCurrentDate: PropTypes.func,
  userId: PropTypes.string,
  isAdmin: PropTypes.bool,
  startKey: PropTypes.string,
  todayKey: PropTypes.string,
  holidays: PropTypes.arrayOf(
    PropTypes.shape({
      date: PropTypes.string,
      name: PropTypes.string,
      type: PropTypes.string,
    }),
  ),
};
