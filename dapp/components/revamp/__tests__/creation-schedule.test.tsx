import "@testing-library/jest-dom";
import {fireEvent, render, screen, waitFor} from "@testing-library/react";
import {CreationDateTimeField, CreationTimeZoneSelect} from "../creation-schedule";
import {RevampThemeProvider} from "../theme";

const button = (name:string) => screen.getByRole("button", {name});
const open = () => fireEvent.click(screen.getByLabelText("Start time"));
function picker(value:string, timeZone="UTC", instant?:number) {
  const change=jest.fn();
  render(<RevampThemeProvider><CreationDateTimeField label="Start time" value={value}
    timeZone={timeZone} instant={instant} disabled={false} onChange={change}/></RevampThemeProvider>);
  open();
  return change;
}

test("compact editor shows two-digit hours and keeps the zone in the accessible label",()=>{
  render(<RevampThemeProvider><CreationDateTimeField compact label="Start time" value="2026-11-16T09:00"
    timeZone="Asia/Shanghai" disabled={true} onChange={jest.fn()}/></RevampThemeProvider>);
  expect(screen.getByText("Nov 16, 2026, 09:00")).toBeInTheDocument();
  expect(screen.getByLabelText("Start time")).toHaveAttribute("title","Nov 16, 2026, 09:00 (UTC+08:00)");
});

test("calendar applies a single day and 24-hour time, preserving leap day", async () => {
  const change=picker("2028-01-31T23:59");
  fireEvent.click(button("Next month"));
  expect(screen.getByText("February 2028")).toBeVisible();
  fireEvent.click(button("2028-02-29"));
  fireEvent.click(button("Increase hour"));
  fireEvent.click(button("Increase minute"));
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(button("Apply"));
  expect(change).toHaveBeenCalledTimes(1);
  expect(change).toHaveBeenCalledWith("2028-02-29T00:00");
  await waitFor(()=>expect(screen.getByLabelText("Start time")).toHaveFocus());
});

test("cancel and Escape discard tentative changes and restore the trigger",async () => {
  const change=picker("2026-11-16T09:00");
  fireEvent.click(button("2026-11-17"));
  fireEvent.click(button("Cancel"));
  expect(screen.queryByRole("dialog")).toBeNull();
  const field=screen.getByLabelText("Start time");
  fireEvent.keyDown(field,{key:"Enter"});
  expect(button("2026-11-16")).toHaveAttribute("aria-pressed","true");
  fireEvent.keyDown(button("2026-11-16"),{key:"ArrowRight"});
  expect(button("2026-11-17")).toHaveAttribute("aria-pressed","true");
  fireEvent.keyDown(document,{key:"Escape"});
  await waitFor(()=>expect(field).toHaveFocus());
  expect(change).not.toHaveBeenCalled();
});

test.each([["2026-03-08T02:30",/does not exist/],["2026-11-01T01:30",/occurs twice/]] as const)(
  "rejects daylight saving boundary %s", (value, message)=>{
    const change=picker(value,"America/New_York");
    fireEvent.click(button("Apply"));
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(change).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeVisible();
  }
);

test("does not re-resolve an unchanged, known instant during a repeated hour",()=>{
  const change=picker("2026-11-01T01:30","America/New_York",Date.parse("2026-11-01T06:30Z")/1000);
  fireEvent.click(button("Apply"));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(change).not.toHaveBeenCalled();
});

test("out of range typed time cannot apply",()=>{
  const change=picker("2026-11-16T09:00");
  fireEvent.change(screen.getByLabelText("Minute"),{target:{value:"62"}});
  fireEvent.click(button("Apply"));
  expect(screen.getByRole("alert")).toHaveTextContent("23:59");
  expect(change).not.toHaveBeenCalled();
});

test("city, half-hour offset, seasonal offset, no results and keyboard choice",()=>{
  const change=jest.fn();
  render(<RevampThemeProvider><CreationTimeZoneSelect value="UTC" dateValue="2026-07-12T09:00" disabled={false} onChange={change}/></RevampThemeProvider>);
  fireEvent.click(button("Campaign time zone"));
  const field=screen.getByLabelText("Search named time zones");
  const search=(value:string)=>fireEvent.change(field,{target:{value}});
  search("UTC+0530");
  expect(screen.getByRole("option",{name:"Asia/Kolkata"})).toHaveTextContent("Kolkata · UTC+05:30");
  search("UTC+5:30");
  expect(screen.getByRole("option",{name:"Asia/Kolkata"})).toBeVisible();
  search("UTC-04:00");
  expect(screen.getByRole("option",{name:"America/New_York"})).toHaveTextContent("New York · UTC-04:00");
  search("no such city");
  expect(screen.getByRole("status")).toHaveTextContent("No matching time zones");
  fireEvent.click(button("Clear time zone search"));
  expect(field).toHaveFocus();
  search("tok");
  expect(screen.getAllByRole("option")).toHaveLength(1);
  fireEvent.keyDown(field,{key:"ArrowDown"});
  fireEvent.keyDown(field,{key:"Enter"});
  expect(change).toHaveBeenCalledWith("Asia/Tokyo");
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("disabled date and zone fields cannot open",()=>{
  render(<RevampThemeProvider>
    <CreationDateTimeField label="Start time" value="" timeZone="UTC" disabled onChange={jest.fn()}/>
    <CreationTimeZoneSelect value="UTC" disabled onChange={jest.fn()}/>
  </RevampThemeProvider>);
  expect(screen.getByLabelText("Start time")).toBeDisabled();
  expect(button("Campaign time zone")).toBeDisabled();
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("enforces the earliest minute in the selected zone for clicks, keys and typed times",()=>{
  const change=jest.fn();
  render(<RevampThemeProvider><CreationDateTimeField label="Start time" value=""
    minimum={Date.parse("2030-04-10T18:15Z")/1000} timeZone="Asia/Shanghai"
    disabled={false} onChange={change}/></RevampThemeProvider>);
  open();
  expect(button("2030-04-10")).toBeDisabled();
  expect(button("Previous month")).toBeDisabled();
  fireEvent.keyDown(button("2030-04-11"),{key:"ArrowLeft"});
  expect(button("2030-04-11")).toHaveAttribute("aria-pressed","true");
  expect(button("Decrease hour")).toBeDisabled();
  expect(button("Decrease minute")).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Minute"),{target:{value:"14"}});
  expect(button("Apply")).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Minute"),{target:{value:"15"}});
  fireEvent.click(button("Apply"));
  expect(change).toHaveBeenCalledWith("2030-04-11T02:15");
});
