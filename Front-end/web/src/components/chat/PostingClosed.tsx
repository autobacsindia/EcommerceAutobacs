/** In place of the message box where only group admins may write. */
export default function PostingClosed() {
  return (
    <p role="status" className="border-t border-gray-200 bg-gray-50 px-4 py-4 text-center text-sm text-gray-600">
      Only group admins can send messages here.
    </p>
  );
}
