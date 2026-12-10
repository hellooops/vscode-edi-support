import { onMounted, onUnmounted } from "vue";


type MessageEventCallback = (data: Vcm["data"]) => void;

function useEvent(eventName: string, func: (event: any) => void) {
  let attached = false;
  onMounted(() => {
    window.addEventListener(eventName, func);
    attached = true;
  });
  onUnmounted(() => {
    if (attached) {
      window.removeEventListener(eventName, func);
      attached = false;
    }
  });
}

export default function useVcm() {
  const vscodeApi = typeof vscode === "undefined" ? undefined : vscode;

  function postMessage(name: string, data?: Vcm["data"]) {
    vscodeApi?.postMessage({
      name,
      data
    });
  }

  function vscodeLog(message: string) {
    postMessage("log", message);
  }

  function onReceiveMessage(vcmName: string, callback: MessageEventCallback) {
    useEvent("message", (event) => {
      const vcm = event?.data as Partial<Vcm> | null | undefined;
      if (vcm && vcmName === vcm.name) {
        callback?.(vcm.data as Vcm["data"]);
      }
    });
  }

  return {
    postMessage,
    vscodeLog,
    onReceiveMessage
  };
}
