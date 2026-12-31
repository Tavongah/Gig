import type { BigieJobDto, BigieTaskDto } from "../../lib/api";
import { DutsCard } from "../DutsCard";
import { CustomsCard } from "./CustomsCard";
import { CustomsDeclarationSummary } from "./CustomsDeclaration";
import { MeetingPlaceCard } from "./MeetingPlaceCard";

/** Meeting-place confirmation and customs tools for one delivery. */
export function DeliveryAssist({
  token,
  task,
  role,
  readOnly = false,
  onSaved
}: {
  token: string;
  task: BigieJobDto | BigieTaskDto;
  role: "customer" | "helper";
  readOnly?: boolean;
  onSaved?: () => void;
}) {
  const open = "availability" in task ? task.availability === "open" : task.status === "OPEN_FOR_OFFERS";
  const beforePickup = open || (task.status === "OFFER_ACCEPTED" && task.locationConfirmation?.open !== false);
  return (
    <>
      {readOnly ? null : (
        <MeetingPlaceCard token={token} taskId={task.id} role={role} pickup={task.location} delivery={task.destination} confirmation={task.locationConfirmation} onSaved={onSaved} />
      )}
      {task.customsDeclaration && (beforePickup || (role === "customer" && task.status !== "DRAFT" && task.status !== "CANCELLED")) ? (
        <DutsCard className="p-4">
          <CustomsDeclarationSummary token={token} taskId={task.id} declaration={task.customsDeclaration} role={role} canAttach={role === "customer" && open} />
        </DutsCard>
      ) : null}
      {task.deliveryScope === "INTERNATIONAL" && !open && task.status !== "DRAFT" ? (
        <CustomsCard key={task.status} token={token} taskId={task.id} currency={task.paymentCurrency} readOnly={readOnly} />
      ) : null}
    </>
  );
}
