interface Props {
  checked: boolean;
  /** Is the product, or any of its models, On Backorder right now? */
  onBackorder: boolean;
  onChange: (checked: boolean) => void;
}

/** Product editor: may customers pre-order this product with a 40% token? */
export default function PreOrderField({ checked, onBackorder, onChange }: Props) {
  return (
    <div className="mb-4 border-t border-gray-200 pt-4">
      <span className="block text-sm font-medium text-gray-700 mb-2">Pre-order</span>
      <div className="flex items-center">
        <input
          id="preOrder"
          type="checkbox"
          name="preOrder"
          checked={checked && onBackorder}
          disabled={!onBackorder}
          aria-describedby="preOrder-help"
          onChange={(e) => onChange(e.target.checked)}
          className="h-4 w-4 text-blue-600 border-gray-300 rounded focus:ring-blue-500 disabled:opacity-50"
        />
        <label htmlFor="preOrder" className="ml-2 text-sm text-gray-700">Customers can pre-order this product with a 40% token</label>
      </div>
      <p id="preOrder-help" className="mt-1 text-xs text-gray-500">
        {onBackorder
          ? 'They pay 40% now and the balance plus freight before dispatch. Nothing shows on the website until pre-orders are switched on for the whole shop.'
          : 'Only for products that are On Backorder. Change the stock to On Backorder first.'}
      </p>
    </div>
  );
}
