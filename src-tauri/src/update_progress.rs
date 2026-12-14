use tauri::ipc::Channel;

pub(crate) struct UpdateDownloadProgress<'a> {
    channel: &'a Channel<u8>,
    downloaded: u64,
    last_percent: Option<u8>,
}

impl<'a> UpdateDownloadProgress<'a> {
    pub(crate) fn new(channel: &'a Channel<u8>) -> Self {
        Self {
            channel,
            downloaded: 0,
            last_percent: None,
        }
    }

    pub(crate) fn record_chunk(&mut self, bytes: usize, total: Option<u64>) {
        self.downloaded += bytes as u64;
        if let Some(total) = total.filter(|&total| total > 0) {
            // Reserve 100% for a completed download, even if the total is inaccurate.
            let percent = ((u128::from(self.downloaded) * 100) / u128::from(total)).min(99) as u8;
            if self.last_percent != Some(percent) {
                self.last_percent = Some(percent);
                let _ = self.channel.send(percent);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};
    use tauri::ipc::InvokeResponseBody;

    #[test]
    fn reports_distinct_percentages_for_cumulative_bytes_when_total_is_known() {
        let messages = Arc::new(Mutex::new(Vec::new()));
        let channel = Channel::new({
            let messages = Arc::clone(&messages);
            move |message| {
                let InvokeResponseBody::Json(json) = message else {
                    panic!("expected a JSON percentage");
                };
                messages.lock().unwrap().push(json);
                Ok(())
            }
        });
        let mut progress = UpdateDownloadProgress::new(&channel);

        progress.record_chunk(10, None);
        progress.record_chunk(10, Some(0));
        assert!(messages.lock().unwrap().is_empty());
        progress.record_chunk(20, Some(1_000));
        progress.record_chunk(1, Some(1_000));
        progress.record_chunk(959, Some(1_000));

        assert_eq!(*messages.lock().unwrap(), ["4", "99"]);
    }
}
