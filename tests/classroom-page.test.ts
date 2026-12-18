import { afterEach, describe, expect, it, vi } from "vitest";
import { ClassroomPageController } from "../src/content/classroom-page";

const pageUrl = "https://basic.smartedu.cn/syncClassroom/classActivity?activityId=course";
let controller: ClassroomPageController;
afterEach(() => { controller?.destroy(); document.body.replaceChildren(); });

describe("compact on-page resource launcher", () => {
  it("starts collapsed and fetches resources only when opened", async () => {
    const send = vi.fn(async () => ({ ok: true, title: "课程", resources: [] }));
    controller = new ClassroomPageController(document, send);
    await controller.update(pageUrl, true);
    const host = document.getElementById("school-ebook-downloader-classroom")!;
    const details = host.shadowRoot!.querySelector("details")!;
    expect(details.open).toBe(false);
    expect(send).not.toHaveBeenCalled();
    details.open = true;
    details.dispatchEvent(new Event("toggle"));
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith({ type: "getClassroomResources", pageUrl }));
    expect(host.shadowRoot?.textContent).toContain("课时资源");
  });
});
