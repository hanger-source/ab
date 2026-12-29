use crate::agent_browser_engine::cdp::client::CdpClient;
use crate::browser::session_manager::{FrameState, SessionManager};
use crate::error::{AbError, AbResult};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

#[derive(Clone)]
pub struct TargetContext {
    pub target_id: String,
    pub root_session_id: String,
    pub root_frame: FrameState,
    pub frames: Vec<FrameState>,
    pub iframe_sessions: HashMap<String, String>,
    pub client: Arc<CdpClient>,
    pub sessions: Arc<SessionManager>,
}

impl TargetContext {
    /// A hidden renderer may suspend its compositor. Request a frame at the
    /// existing viewport size: a clip or scale can change hit testing on the
    /// next wheel. Discard the image without creating an artifact.
    pub async fn render_frame(&self, budget: Duration) -> Result<(), String> {
        self.client
            .send_command_with_timeout(
                "Page.captureScreenshot",
                Some(json!({
                    "fromSurface": true,
                    "captureBeyondViewport": false,
                    "format": "jpeg",
                    "quality": 0,
                    "optimizeForSpeed": true
                })),
                Some(&self.root_session_id),
                budget,
            )
            .await?;
        Ok(())
    }

    /// Chrome can queue wheel and move events until the next compositor
    /// frame. Submit once and allow time for normal rendering. A blocking
    /// wheel listener runs on the first frame. Chrome may apply the default
    /// scroll on the next one, after deciding whether it was cancelled.
    pub async fn dispatch_frame_input(
        &self,
        session_id: &str,
        event: Value,
    ) -> Result<Value, String> {
        let wheel = event["type"] == "mouseWheel";
        let receipt = self
            .client
            .send_command_receipt("Input.dispatchMouseEvent", Some(event), Some(session_id))
            .await?;
        let ack = receipt.wait();
        tokio::pin!(ack);
        if let Ok(result) = tokio::time::timeout(Duration::from_millis(32), &mut ack).await {
            return result;
        }
        let render = async {
            self.render_frame(Duration::from_secs(2)).await?;
            if wheel {
                self.render_frame(Duration::from_secs(2)).await?;
            }
            Ok::<_, String>(())
        };
        let (result, frame) = tokio::join!(ack, render);
        if let Err(message) = frame {
            eprintln!(
                "[ab.input] frame_request_failed target_id={} error={message}",
                self.target_id
            );
        }
        result
    }

    pub async fn resolve(sessions: Arc<SessionManager>, target_id: &str) -> AbResult<Self> {
        let root_session_id = sessions.root_session(target_id).await?;
        let frames = sessions.ensure_frames(target_id).await?;
        let root_frame = frames
            .iter()
            .find(|frame| frame.parent_id.is_none())
            .cloned()
            .ok_or_else(|| {
                AbError::new(
                    "frame_not_found",
                    "browser.context.root_frame",
                    format!("tab {target_id} has no root frame"),
                )
            })?;
        Ok(Self {
            target_id: target_id.to_owned(),
            root_session_id,
            root_frame,
            frames,
            iframe_sessions: sessions.iframe_sessions(target_id).await,
            client: sessions.client(),
            sessions,
        })
    }
}
