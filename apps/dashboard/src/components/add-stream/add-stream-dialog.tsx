import type { AddStreamDeps } from "../../hooks/scan-detail/streams/use-add-stream.js";
import { useAddStream } from "../../hooks/scan-detail/streams/use-add-stream.js";
import { ModalFrame } from "../modal/modal-frame.js";
import { DialogBody } from "./add-stream-sections.js";

/** Add-stream dialog with drift confirmation: the state machine lives in
 * useAddStream, the step markup in add-stream-sections; this shell owns the
 * dialog chrome — role, label, Escape-to-close and the card frame. */

export const AddStreamDialog = ({
  onOpenScan,
  ...props
}: AddStreamDeps & { readonly onOpenScan: (scanId: string) => void }): React.JSX.Element => {
  const { onClose, scan } = props;
  const dialog = useAddStream(props);
  return (
    <ModalFrame label="Add stream" onClose={onClose}>
      <div className="w-[480px] max-w-[90vw] border border-control bg-bg p-4 shadow-lg">
        <h2 className="text-sm text-ink">Add stream to {scan.repoName}</h2>
        <DialogBody
          state={dialog.state}
          options={props.options}
          confirmRef={dialog.confirmRef}
          pick={dialog.pick}
          confirm={dialog.confirm}
          reset={dialog.reset}
          onClose={onClose}
          onOpenScan={onOpenScan}
        />
      </div>
    </ModalFrame>
  );
};
