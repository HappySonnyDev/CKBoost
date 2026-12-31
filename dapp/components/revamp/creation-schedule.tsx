"use client";

import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import * as Popover from "@radix-ui/react-popover";
import { creationDateInput, creationUnixTime } from "@/lib/revamp/creation-content";
import { formatCampaignDeadline, formatCampaignSchedule } from "@/lib/revamp/campaign-discovery";
import { RevampButton, RevampIcon } from "./ui";
import { useRevampTheme } from "./theme";
import styles from "./creation-schedule.module.css";

const featured = ["UTC", "America/Los_Angeles", "America/New_York", "Europe/London", "Europe/Paris",
  "Asia/Kolkata", "Asia/Shanghai", "Asia/Tokyo", "Australia/Sydney"];

function zoneLabel(zone: string, date: number, compact=false) {
  const name = zone.split("/").pop()!.replaceAll("_", " ");
  const offset = new Intl.DateTimeFormat("en", {timeZone: zone, timeZoneName: "longOffset"})
    .formatToParts(date).find(p => p.type === "timeZoneName")?.value;
  const utc = !offset || offset === "GMT" ? "UTC+00:00" : offset.replace("GMT", "UTC");
  if (compact) return utc;
  const suffix = zone === "Europe/London" ? (utc === "UTC+00:00" ? " (GMT)" : " (BST)") : "";
  return `${name} · ${utc}${suffix}`;
}

function cityOptions(value: string, date: number) {
  const zones = new Set(featured);
  for (const zone of Intl.supportedValuesOf?.("timeZone") ?? []) {
    if (zone !== "Asia/Calcutta") zones.add(zone);
  }
  zones.add(value);
  return [...zones].map(zone => ({zone, label: zoneLabel(zone, date)}));
}

function matchingKey(text: string) {
  return text.toLowerCase().replace(/[_\s:]/g, "").replace(/([+-])(\d)(?=(?:\d{2})?$)/, (_, sign, hr) => sign + "0" + hr);
}

type ZoneProps = {compact?: boolean; value: string; disabled: boolean; onChange: (value: string) => void; dateValue?: string; instant?: number};

export function CreationTimeZoneSelect({compact, value, disabled, onChange, dateValue, instant}: ZoneProps) {
  const {portalContainer} = useRevampTheme();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [active, setActive] = useState(-1);
  const listId = useId();
  const field = useRef<HTMLInputElement>(null);
  const [fallbackDate] = useState(() => Date.now());
  const date = useMemo(() => {
    if (instant !== undefined) return instant * 1000;
    if (dateValue) {
      try { return creationUnixTime(dateValue, value) * 1000; } catch { /* Incomplete wall time */ }
    }
    return fallbackDate;
  }, [instant, dateValue, value, fallbackDate]);
  const options = useMemo(() => open ? cityOptions(value, date) : [], [date, open, value]);
  const query = matchingKey(search);
  // Match a city or word prefix so "tok" finds Tokyo without also matching Vostok.
  const matches = options.filter(({zone, label}) =>
    zone.split(/[/_]/).some(part => matchingKey(part).startsWith(query)) ||
    matchingKey(zone).startsWith(query) || matchingKey(label).startsWith(query) ||
    (/^(?:utc|[+-]|\d)/.test(query) && matchingKey(label).includes(query)));
  function choose(zone: string) {
    if (zone !== value) onChange(zone);
    setOpen(false);
  }
  function searchKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      const option = matches[active] ?? (matches.length === 1 ? matches[0] : undefined);
      if (option) choose(option.zone);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!matches.length) return;
      const next = event.key === "ArrowDown" ? (active + 1) % matches.length
        : active <= 0 ? matches.length - 1 : active - 1;
      setActive(next);
      document.getElementById(listId + "-" + next)?.scrollIntoView?.({block: "nearest"});
    }
  }
  return <Popover.Root open={open && !disabled} onOpenChange={next => {setOpen(next); setSearch(""); setActive(-1);}}>
    <Popover.Trigger asChild>
      <button type="button" className={styles.zoneTrigger} disabled={disabled} aria-label="Campaign time zone" title={value}>
        <span>{zoneLabel(value, date, compact)}</span><i aria-hidden className={styles.caret}/>
      </button>
    </Popover.Trigger>
    <Popover.Portal container={portalContainer ?? undefined}>
      <Popover.Content className={styles.zones} aria-label="Choose time zone" align="start" sideOffset={4} collisionPadding={12}>
        <div className={styles.search}>
          <RevampIcon name="search"/>
          <input ref={field} autoComplete="off" aria-label="Search named time zones" placeholder="Search city or UTC offset"
            aria-controls={listId} aria-activedescendant={matches[active] ? listId + "-" + active : undefined}
            value={search} onKeyDown={searchKey} onChange={e => {setSearch(e.target.value); setActive(-1);}}/>
          {search && <button type="button" className={styles.clear} aria-label="Clear time zone search"
            onClick={() => {setSearch(""); setActive(-1); field.current?.focus();}}/>}
        </div>
        <div className={styles.zoneList} id={listId} role="listbox" aria-label="Named time zones">
          {matches.map(({zone, label}, i) => <button type="button" id={listId + "-" + i} key={zone}
            role="option" aria-selected={zone === value} aria-label={zone} title={label} tabIndex={-1}
            data-active={active === i} onClick={() => choose(zone)}>
            <span>{label}</span>{zone === value && <i aria-hidden className={styles.check}/>}
          </button>)}
        </div>
        {!matches.length && <p role="status">No matching time zones.</p>}
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}

const two = (n: number) => String(n).padStart(2, "0");
const monthName = new Intl.DateTimeFormat("en-US", {month:"long", year:"numeric", timeZone:"UTC"});
const dayMs = 86400000;
const dayKey = (date: number) => new Date(date).toISOString().slice(0, 10);
const startMonth = (date: number) => Date.parse(dayKey(date).slice(0, 7) + "-01T00:00Z");
function adjacentMonth(date: number, step: number) {
  const first = new Date(startMonth(date));
  first.setUTCMonth(first.getUTCMonth() + step);
  const last = new Date(first);
  last.setUTCMonth(first.getUTCMonth() + 1, 0);
  first.setUTCDate(Math.min(new Date(date).getUTCDate(), last.getUTCDate()));
  return first.getTime();
}

function TimePart({name, value, set, min}: {min: number; name: "hour" | "minute"; value: string; set: (value: string) => void}) {
  const limit = name === "hour" ? 24 : 60;
  const next = (delta: number) => (Number(value) + delta + limit) % limit;
  const move = (delta: number) => { if (next(delta) >= min) set(two(next(delta))); };
  return <div className={styles.part}>
    <button type="button" disabled={next(1) < min} aria-label={"Increase " + name} onClick={() => move(1)}><i className={styles.up} aria-hidden/></button>
    <input aria-label={name === "hour" ? "Hour" : "Minute"} autoComplete="off" inputMode="numeric"
      value={value} onFocus={e => e.currentTarget.select()} maxLength={2}
      onChange={e => {if (/^\d{0,2}$/.test(e.target.value)) set(e.target.value);}}
      onBlur={() => {if (value) set(two(Number(value)));}}
      onKeyDown={e => {
        if (e.key === "ArrowUp" || e.key === "ArrowDown") {e.preventDefault(); move(e.key === "ArrowUp" ? 1 : -1);}
      }}/>
    <button type="button" disabled={next(-1) < min} aria-label={"Decrease " + name} onClick={() => move(-1)}><i className={styles.down} aria-hidden/></button>
  </div>;
}

type DateProps = {minimum?: number; compact?: boolean; twoDigitHour?: boolean; deadline?: boolean; label: string; value: string; timeZone: string; instant?: number; disabled: boolean; onChange: (value: string) => void; inputId?: string; errorId?: string};
type CalendarProps = Pick<DateProps, "minimum" | "value" | "timeZone" | "onChange" | "instant"> & {close: () => void};

function Calendar({minimum, value, timeZone, instant, onChange, close}: CalendarProps) {
  const [today] = useState(() => creationDateInput(Date.now() / 1000, timeZone).slice(0,10));
  const floor = minimum === undefined ? "" : creationDateInput(minimum, timeZone);
  const firstDay = floor ? Date.parse(floor.slice(0,10)+"T00:00Z") : -Infinity;
  const initialValue = value && value >= floor ? value : floor;
  // UTC arithmetic here refers to calendar squares only. Resolve the wall time in the selected zone on Apply.
  const [day, setDay] = useState(() => {
    const initial = Date.parse(initialValue.slice(0,10) + "T00:00Z");
    return Number.isFinite(initial) ? initial : Date.parse(today + "T00:00Z");
  });
  const [hour, setHour] = useState(initialValue.slice(11,13) || "09");
  const [minute, setMinute] = useState(initialValue.slice(14,16) || "00");
  const [error, setError] = useState("");
  const grid = useRef<HTMLDivElement>(null);
  const earliest = floor.startsWith(dayKey(day)) ? floor.slice(11) : "00:00";
  const minHour = Number(earliest.slice(0,2));
  const minMinute = Number(hour) === minHour ? Number(earliest.slice(3)) : 0;
  const next = dayKey(day) + "T" + two(Number(hour)) + ":" + two(Number(minute));
  const tooEarly = next < floor;
  const first = startMonth(day);
  const firstMonday = first - ((new Date(first).getUTCDay()+6)%7)*dayMs;
  const select = (date: number, moveFocus = false) => {
    const year = new Date(date).getUTCFullYear();
    if (date < firstDay || year < 1 || year > 9999) return;
    if (date === firstDay && two(Number(hour))+":"+two(Number(minute)) < floor.slice(11)) {
      setHour(floor.slice(11,13));
      setMinute(floor.slice(14));
    }
    setDay(date);
    setError("");
    if (moveFocus) requestAnimationFrame(() => grid.current?.querySelector<HTMLButtonElement>('[tabindex="0"]')?.focus());
  };
  function key(event: KeyboardEvent<HTMLButtonElement>) {
    const weekday = (new Date(day).getUTCDay()+6)%7;
    const steps: Record<string,number> = {ArrowLeft:-1, ArrowRight:1, ArrowUp:-7, ArrowDown:7, Home:-weekday, End:6-weekday};
    if (event.key in steps) select(day + steps[event.key]*dayMs, true);
    else if (event.key === "PageUp" || event.key === "PageDown") select(adjacentMonth(day, event.key === "PageUp" ? -1 : 1),true);
    else return;
    event.preventDefault();
  }
  function apply() {
    if (!hour || !minute || Number(hour) >= 24 || Number(minute) >= 60) {
      setError("Enter a time between 00:00 and 23:59.");
      return;
    }
    if (tooEarly) return;
    if (next !== value || instant === undefined) {
      try { creationUnixTime(next, timeZone); }
      catch (e) {setError(e instanceof Error ? e.message : "Choose another time."); return;}
    }
    if (next !== value) onChange(next);
    close();
  }
  return <>
    <div className={styles.columns}>
      <div className={styles.calendar}>
        <div className={styles.month}>
          <button type="button" aria-label="Previous month" disabled={first <= firstDay} onClick={() => select(Math.max(firstDay, adjacentMonth(day,-1)))}><i className={styles.previous} aria-hidden/></button>
          <strong aria-live="polite">{monthName.format(first)}</strong>
          <button type="button" aria-label="Next month" onClick={() => select(adjacentMonth(day,1))}><i className={styles.next} aria-hidden/></button>
        </div>
        <div className={styles.days} ref={grid}>
          {["Mo","Tu","We","Th","Fr","Sa","Su"].map(s => <span key={s}>{s}</span>)}
          {Array.from({length:42},(_,i) => {
            const date = firstMonday + i*dayMs;
            const iso = dayKey(date);
            return <button key={iso} type="button" aria-label={iso} disabled={date < firstDay} aria-pressed={day === date}
              aria-current={iso === today ? "date" : undefined} data-other={startMonth(date) !== first}
              tabIndex={date === day ? 0 : -1} onClick={() => select(date)} onKeyDown={key}>{Number(iso.slice(-2))}</button>;
          })}
        </div>
      </div>
      <div className={styles.time}>
        <strong>Time</strong>
        <div><TimePart name="hour" min={minHour} value={hour} set={v=>{setHour(v);setError("");}}/>:<TimePart name="minute" min={minMinute} value={minute} set={v=>{setMinute(v);setError("");}}/></div>
        <small>24-hour</small>
      </div>
    </div>
    {tooEarly && <p role="alert" className={styles.error}>Choose {floor.slice(11)} or later on {floor.slice(0,10)}.</p>}
    {error && !tooEarly && <p role="alert" className={styles.error}>{error}</p>}
    <div className={styles.actions}>
      <RevampButton variant="secondary" size="small" onClick={close}>Cancel</RevampButton>
      <RevampButton size="small" disabled={tooEarly} onClick={apply}>Apply</RevampButton>
    </div>
  </>;
}

export function CreationScheduledTime({value,timeZone,instant}:Pick<DateProps,"value"|"timeZone"|"instant">) {
  if(!value)return null;
  let schedule;
  try { schedule = formatCampaignSchedule((instant ?? creationUnixTime(value,timeZone)) * 1000, timeZone); }
  catch { return null; }
  return <small className={styles.hint}>{schedule} · {timeZone}</small>;
}

export function CreationDateTimeField({minimum,compact,twoDigitHour,deadline,label,value,timeZone,instant,disabled,onChange,inputId,errorId}: DateProps) {
  const {portalContainer} = useRevampTheme();
  const [open,setOpen]=useState(false);
  const trigger=useRef<HTMLInputElement>(null);
  const panel=useRef<HTMLDivElement>(null);
  const min = minimum === undefined ? undefined : creationDateInput(minimum,timeZone);
  let display="Select date and time";
  const format=deadline ? formatCampaignDeadline : formatCampaignSchedule;
  try{if(value) display=format((instant??creationUnixTime(value,timeZone))*1000,timeZone);}catch{display=value;}
  // Reward periods use HH:mm with the offset. The compact editor has a separate time zone field.
  if(compact || twoDigitHour) display=display.replace(/, (\d):/,", 0$1:");
  return <Popover.Root open={open && !disabled} onOpenChange={setOpen}>
    <div className={styles.field} data-schedule-field="" data-deadline={deadline} data-open={open} data-disabled={disabled} data-empty={!value}>
      <i className={styles.calendarIcon} aria-hidden/>
      <span className={styles.display} aria-hidden>{compact ? display.replace(/ \(UTC[+-]\d{2}:\d{2}\)$/, "") : display}</span>
      <span className={styles.sr}>{value ? `${display} · ${timeZone}` : ""}</span>
      {/* Keyboard users can still type a date directly. Enter or Alt+Down opens the same picker as a click. */}
      <Popover.Trigger asChild>
        <input ref={trigger} id={inputId} aria-label={label} type="datetime-local" min={min} value={value} disabled={disabled}
          aria-invalid={errorId ? true : undefined} aria-describedby={errorId}
          title={display} onChange={e=>{
            const next=e.target.value;
            if (!next || !min || next>=min) onChange(next);
          }}
          onPointerDown={e=>{if(e.button===0)e.preventDefault();}}
          onKeyDown={e=>{
            if (e.key==="Enter" || e.key===" " || (e.altKey && e.key==="ArrowDown")) {
              e.preventDefault();setOpen(true);
            }
          }}/>
      </Popover.Trigger>
    </div>
    <Popover.Portal container={portalContainer ?? undefined}>
      <Popover.Content ref={panel} className={styles.picker} align="start" sideOffset={4} collisionPadding={12}
        onOpenAutoFocus={e=>{
          const selected=panel.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
          if(selected){e.preventDefault();selected.focus({preventScroll:true});}
        }}
        aria-label={label+" calendar"} onCloseAutoFocus={e=>{e.preventDefault();trigger.current?.focus({preventScroll:true});}}>
        <Calendar minimum={minimum} key={timeZone + value} value={value} timeZone={timeZone} instant={instant}
          onChange={onChange} close={()=>setOpen(false)}/>
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}
