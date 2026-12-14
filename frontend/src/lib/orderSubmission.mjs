export async function downloadOrderDraftThenSubmit(download, submit, onDownloadFailure) {
  try {
    await download();
  } catch (error) {
    onDownloadFailure(error);
  }
  return submit();
}
