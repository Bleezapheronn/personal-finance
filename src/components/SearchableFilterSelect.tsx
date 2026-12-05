import React, { useState, useRef, useEffect } from "react";
import {
  IonSearchbar,
  IonList,
  IonItem,
  IonLabel,
  IonIcon,
} from "@ionic/react";
import { chevronDown, closeCircle } from "ionicons/icons";
import "./SearchableFilterSelect.css";

interface SearchableFilterSelectProps {
  label: string;
  placeholder?: string;
  value: number | undefined;
  options: Array<{ id: number | undefined; name: string }>;
  onIonChange: (value: number | undefined) => void;
  disabled?: boolean;
}

export const SearchableFilterSelect: React.FC<SearchableFilterSelectProps> = ({
  label,
  placeholder = "Select...",
  value,
  options,
  onIonChange,
  disabled = false,
}) => {
  const [searchText, setSearchText] = useState("");
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const searchbarRef = useRef<HTMLIonSearchbarElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const filteredOptions = options.filter((opt) =>
    opt.name.toLowerCase().includes(searchText.toLowerCase())
  );

  const selectedOption = options.find((opt) => opt.id === value);

  // Close when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
        setSearchText("");
      }
    };

    if (isOpen) {
      document.addEventListener("mousedown", handleClickOutside);
    }

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isOpen]);

  // Focus searchbar when dropdown opens
  useEffect(() => {
    if (isOpen && searchbarRef.current) {
      setTimeout(() => {
        searchbarRef.current?.getInputElement().then((el) => el.focus());
      }, 0);
    }
  }, [isOpen]);

  const handleSelect = (id: number | undefined) => {
    if (disabled) return;
    onIonChange(id);
    setIsOpen(false);
    setSearchText("");
    requestAnimationFrame(() => triggerRef.current?.focus());
  };

  const handleOpen = () => {
    if (disabled) return;
    setIsOpen(true);
    setSearchText("");
  };

  // NEW: Handle clear button click
  const handleClear = (e: React.MouseEvent) => {
    if (disabled) return;
    e.preventDefault();
    e.stopPropagation();
    onIonChange(undefined);
    setSearchText("");
    // Keep dropdown open if it was already open
  };

  return (
    <div ref={containerRef} style={{ position: "relative" }} aria-disabled={disabled}
      onKeyDown={(event) => {
        if (!isOpen) return;
        if (event.key === "Escape") {
          event.preventDefault();
          setIsOpen(false);
          setSearchText("");
          requestAnimationFrame(() => triggerRef.current?.focus());
        }
        if (event.key === "Enter" && event.target instanceof HTMLInputElement) event.preventDefault();
      }}>
      {!isOpen && (
        <div className="searchable-filter-trigger">
          <button type="button" ref={triggerRef} className="searchable-filter-trigger__open"
            disabled={disabled} aria-expanded={false} onClick={handleOpen}
            aria-label={selectedOption ? `${placeholder}: ${selectedOption.name}` : placeholder}>
            <span className={selectedOption ? undefined : "searchable-filter-trigger__placeholder"}>
              {selectedOption?.name ?? placeholder}
            </span>
            <IonIcon icon={chevronDown} aria-hidden="true" />
          </button>
          {selectedOption && (
            <button type="button" className="searchable-filter-trigger__clear" onClick={handleClear}
              disabled={disabled} title="Clear selection" aria-label="Clear selection">
              <IonIcon icon={closeCircle} aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {/* Open State - Shows search + filtered options */}
      {isOpen && (
        <div
          style={{
            position: "absolute",
            top: "100%",
            left: 0,
            right: 0,
            backgroundColor: "var(--ion-background-color)",
            border: "1px solid var(--ion-color-medium)",
            borderRadius: "4px",
            minWidth: "100%",
            zIndex: 1000,
            boxShadow: "0 4px 12px rgba(0,0,0,0.15)",
            overflow: "hidden",
          }}
        >
          {/* Searchbar at top */}
          <div style={{ borderBottom: "1px solid var(--ion-color-medium)" }}>
            <IonSearchbar
              ref={searchbarRef}
              value={searchText}
              onIonInput={(e) => setSearchText(e.detail.value || "")}
              placeholder={`Search ${label.toLowerCase()}...`}
              animated
              style={{
                padding: "0",
              }}
              className="searchable-filter-searchbar"
            />
          </div>

          {/* Filtered Options List */}
          <IonList
            style={{
              maxHeight: "300px",
              overflowY: "auto",
              padding: "0",
              margin: "0",
            }}
          >
            {filteredOptions.length > 0 ? (
              filteredOptions.map((option) => (
                <IonItem
                  key={option.id}
                  button
                  onClick={() => handleSelect(option.id)}
                  detail={false}
                  style={{
                    backgroundColor:
                      value === option.id
                        ? "var(--ion-color-primary-tint)"
                        : "transparent",
                    borderBottom: "1px solid var(--ion-color-light)",
                  }}
                >
                  <IonLabel>{option.name}</IonLabel>
                </IonItem>
              ))
            ) : (
              <IonItem disabled>
                <IonLabel style={{ textAlign: "center", width: "100%" }}>
                  No results found
                </IonLabel>
              </IonItem>
            )}
          </IonList>
        </div>
      )}
    </div>
  );
};
