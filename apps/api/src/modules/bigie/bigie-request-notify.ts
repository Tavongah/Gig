/**
 * One notice when a delivery request opens.
 * Recipients are approved, eligible Bigies who are connected or have an enabled
 * device token, so a background app can still receive it. Copy has no address.
 */
import type { Prisma } from "@prisma/client";
import { peekSocketServer } from "../../lib/socket.js";
import { boardCountryFor, localTaskMatchesBoard } from "../country/country.service.js";
import { deliveryRequestNotice, recipientCanReceiveRequest } from "../notifications/participant-notify.js";
import { enqueueOutboxEvent } from "../notifications/outbox.service.js";
import { helperCanSeeNewTask, listEligibleBigies } from "./coverage.service.js";

type RequestRow = {
  id: string;
  customerId: string;
  locationLat?: unknown;
  locationLng?: unknown;
  destinationLat?: unknown;
  destinationLng?: unknown;
  deliveryScope: string | null;
  locationCountry: string | null;
  destinationCountry: string | null;
  awaitingAvailability?: boolean;
};

type Db = Prisma.TransactionClient;

function hasStops(task: RequestRow): boolean {
  return task.locationLat != null && task.locationLng != null && task.destinationLat != null && task.destinationLng != null;
}

export async function enqueueEligibleDeliveryRequest(db: Db, task: RequestRow): Promise<number> {
  try {
    return await enqueueEligibleDeliveryRequestUnsafe(db, task);
  } catch {
    console.warn("[notify] delivery request enqueue failed");
    return 0;
  }
}

async function enqueueEligibleDeliveryRequestUnsafe(db: Db, task: RequestRow): Promise<number> {
  const helpers = await listEligibleBigies(db, task.customerId, "bigie");
  const copy = deliveryRequestNotice();
  let queued = 0;
  for (const helper of helpers) {
    if (!helper.free || helper.userId === task.customerId) continue;
    const covers = hasStops(task) ? helperCanSeeNewTask(helper, task) : false;
    let boardMatch = false;
    if (task.deliveryScope === "INTERNATIONAL" && task.locationCountry && task.destinationCountry) {
      if ("awaitingAvailability" in task && task.awaitingAvailability) continue;
      const { internationalMatchingOpenForCustomer } = await import("./international-checkout.service.js");
      if (!(await internationalMatchingOpenForCustomer(task.customerId))) continue;
      const { internationalBoardReady } = await import("./identity.service.js");
      boardMatch = await internationalBoardReady(helper.userId, task.locationCountry, task.destinationCountry);
    } else {
      const board = await boardCountryFor(helper.userId, db);
      boardMatch = Boolean(board && localTaskMatchesBoard(task, board));
    }
    if (!covers && !boardMatch) continue;
    const token = await db.devicePushToken.findFirst({
      where: { userId: helper.userId, enabled: true, disabledAt: null },
      select: { id: true }
    });
    let socketConnected = false;
    const io = peekSocketServer();
    if (io) {
      const sockets = await io.in(`user:${helper.userId}`).fetchSockets();
      socketConnected = sockets.length > 0;
    }
    if (!recipientCanReceiveRequest({ eligible: true, pushEnabled: Boolean(token), socketConnected })) continue;
    await enqueueOutboxEvent(
      {
        eventKey: `bigie.request.${task.id}.${helper.userId}`,
        type: copy.type,
        recipientUserId: helper.userId,
        taskId: task.id,
        title: copy.title,
        body: copy.body,
        screen: "HelperJobs"
      },
      db
    );
    queued += 1;
  }
  return queued;
}
