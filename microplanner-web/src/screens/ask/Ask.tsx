// "Ask about this plan": the button in the header and the panel behind it. Nothing of the conversation is stored;
// leaving the plan ends it.

import { useState } from "react";
import { createPortal } from "react-dom";
import type { Microplan } from "../../api/types";
import { Drawer } from "../../components/Drawer";
import { Messages } from "./Messages";
import { QuestionForm } from "./QuestionForm";
import { useConversation } from "./useConversation";

export function Ask({ plan, onChange }: { plan: Microplan; onChange: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const conversation = useConversation(plan, onChange);
  return (
    <>
      <button className="s small ask-button" onClick={() => setOpen(true)}>
        Ask
      </button>
      {open &&
        createPortal(
          <Drawer
            label="Ask about this plan"
            heading="Ask about this plan"
            onClose={() => setOpen(false)}
            footer={<QuestionForm conversation={conversation} />}
          >
            <Messages plan={plan} conversation={conversation} />
          </Drawer>,
          document.body, // the header would keep the panel below the page
        )}
    </>
  );
}
